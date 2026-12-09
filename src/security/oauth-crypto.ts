import crypto from 'crypto';
import { config } from '../config/index.js';
import { MoodleUserSession } from '../domain/types.js';

const CLIENT_PREFIX = 'mc_v1';
const CODE_PREFIX = 'oa_v1';
const REFRESH_PREFIX = 'rt_v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface SealedRefreshTokenPayload {
  client_id: string;
  scope: string;
  session: Omit<MoodleUserSession, 'iat' | 'exp'>;
  iat: number;
  exp: number;
}

export interface RegisteredOAuthClient {
  client_name: string;
  redirect_uris: string[];
  iat: number;
}

export interface SealedAuthCodePayload {
  jti: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: 'S256';
  resource?: string;
  scope: string;
  session: Omit<MoodleUserSession, 'iat' | 'exp'>;
  iat: number;
  exp: number;
}

function deriveOAuthKey(purpose: string, secret: string = config.security.sessionSecret): Buffer {
  return crypto.createHash('sha256').update(`${purpose}:${secret}`).digest();
}

function sealJson(prefix: string, purpose: string, payload: unknown, secret?: string): string {
  const key = deriveOAuthKey(purpose, secret);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const encoded = Buffer.concat([iv, tag, ciphertext]).toString('base64url');
  return `${prefix}.${encoded}`;
}

function unsealJson<T>(raw: string, prefix: string, purpose: string, secret?: string): T | null {
  if (!raw || typeof raw !== 'string') return null;
  const dotIdx = raw.indexOf('.');
  if (dotIdx === -1) return null;
  if (raw.slice(0, dotIdx) !== prefix) return null;

  const encoded = raw.slice(dotIdx + 1);
  if (!encoded) return null;

  try {
    const buf = Buffer.from(encoded, 'base64url');
    if (buf.length <= IV_BYTES + TAG_BYTES) return null;
    const iv = buf.subarray(0, IV_BYTES);
    const tag = buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = buf.subarray(IV_BYTES + TAG_BYTES);

    const key = deriveOAuthKey(purpose, secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plaintext) as T;
  } catch {
    return null;
  }
}

/**
 * Seal Dynamic Client Registration metadata into a stateless client_id so multi-process
 * deployments (PM2 / Docker replicas) require zero external database.
 */
export function sealOAuthClient(
  clientName: string,
  redirectUris: string[],
  secret?: string
): string {
  const payload: RegisteredOAuthClient = {
    client_name: clientName.slice(0, 80),
    redirect_uris: redirectUris,
    iat: Date.now(),
  };
  return sealJson(CLIENT_PREFIX, 'oauth-client', payload, secret);
}

export function unsealOAuthClient(clientId: string, secret?: string): RegisteredOAuthClient | null {
  const parsed = unsealJson<RegisteredOAuthClient>(clientId, CLIENT_PREFIX, 'oauth-client', secret);
  if (!parsed || !Array.isArray(parsed.redirect_uris) || parsed.redirect_uris.length === 0) {
    return null;
  }
  return parsed;
}

/**
 * Seal a short-lived (5 minute) OAuth 2.1 authorization code bound to PKCE + redirect_uri.
 */
export function sealAuthCode(
  input: Omit<SealedAuthCodePayload, 'jti' | 'iat' | 'exp'>,
  ttlSeconds = 300,
  secret?: string
): string {
  const iat = Date.now();
  const payload: SealedAuthCodePayload = {
    ...input,
    jti: crypto.randomBytes(16).toString('hex'),
    iat,
    exp: iat + ttlSeconds * 1000,
  };
  return sealJson(CODE_PREFIX, 'oauth-code', payload, secret);
}

export function unsealAuthCode(code: string, secret?: string): SealedAuthCodePayload | null {
  const parsed = unsealJson<SealedAuthCodePayload>(code, CODE_PREFIX, 'oauth-code', secret);
  if (!parsed || !parsed.jti || !parsed.code_challenge || !parsed.redirect_uri || !parsed.session?.token) {
    return null;
  }
  if (typeof parsed.exp !== 'number' || Date.now() >= parsed.exp) {
    return null;
  }
  return parsed;
}

/** Seal a 30-day OAuth 2.1 refresh token bound to client_id (stateless AES-256-GCM). */
export function sealRefreshToken(
  input: Omit<SealedRefreshTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 30 * 24 * 60 * 60,
  secret?: string
): string {
  const iat = Date.now();
  const payload: SealedRefreshTokenPayload = {
    ...input,
    iat,
    exp: iat + ttlSeconds * 1000,
  };
  return sealJson(REFRESH_PREFIX, 'oauth-refresh', payload, secret);
}

export function unsealRefreshToken(
  token: string,
  secret?: string
): SealedRefreshTokenPayload | null {
  const parsed = unsealJson<SealedRefreshTokenPayload>(token, REFRESH_PREFIX, 'oauth-refresh', secret);
  if (!parsed || !parsed.client_id || !parsed.session?.token || !parsed.session?.userid) {
    return null;
  }
  if (typeof parsed.exp !== 'number' || Date.now() >= parsed.exp) {
    return null;
  }
  return parsed;
}

/** Verify PKCE S256 code_verifier against stored code_challenge using timing-safe comparison. */
export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier || !codeChallenge || codeVerifier.length < 43 || codeVerifier.length > 128) {
    return false;
  }
  const computed = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(codeChallenge, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Allowed redirect URI validation for Dynamic Client Registration (RFC 7591 + MCP OAuth 2.1). */
export function isValidRedirectUri(uri: string): boolean {
  if (!uri || typeof uri !== 'string' || uri.length > 512) return false;
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false; // OAuth 2.1 forbids fragments in redirect_uri
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    ) {
      return true;
    }
    // Allow native desktop custom URI schemes used by MCP clients (e.g., cursor://, claude://, antigravity://)
    const scheme = parsed.protocol.slice(0, -1).toLowerCase();
    const blockedSchemes = new Set(['http', 'javascript', 'data', 'vbscript', 'file', 'blob']);
    if (!blockedSchemes.has(scheme) && /^[a-z][a-z0-9+.-]*$/.test(scheme)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Trusted well-known MCP client callback hosts for clients that skip Dynamic Client Registration. */
const TRUSTED_STATIC_CALLBACK_HOSTS = new Set([
  'claude.ai',
  'console.anthropic.com',
  'chatgpt.com',
  'chat.openai.com',
  'localhost',
  '127.0.0.1',
]);

export function resolveAuthorizedClient(
  clientId: string,
  redirectUri: string
): { valid: boolean; clientName: string } {
  if (!clientId || !isValidRedirectUri(redirectUri)) {
    return { valid: false, clientName: 'MCP Client' };
  }

  const registered = unsealOAuthClient(clientId);
  if (registered) {
    const match = registered.redirect_uris.includes(redirectUri);
    return { valid: match, clientName: registered.client_name || 'MCP Client' };
  }

  // Fallback for static pre-configured clients on trusted callback hosts or desktop schemes
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol === 'https:' && TRUSTED_STATIC_CALLBACK_HOSTS.has(parsed.hostname)) {
      return { valid: true, clientName: parsed.hostname };
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return { valid: true, clientName: 'Local MCP Client' };
    }
    const scheme = parsed.protocol.slice(0, -1).toLowerCase();
    if (['cursor', 'claude', 'antigravity', 'vscode'].includes(scheme)) {
      return { valid: true, clientName: scheme.charAt(0).toUpperCase() + scheme.slice(1) };
    }
  } catch {
    /* invalid */
  }
  return { valid: false, clientName: 'MCP Client' };
}
