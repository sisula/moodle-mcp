import crypto from 'crypto';
import { config } from '../config/index.js';
import { AuthenticationError } from '../domain/errors.js';
import { MoodleUserSession } from '../domain/types.js';

const TOKEN_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

/**
 * Encrypt a MoodleUserSession into an opaque, tamper-proof AES-256-GCM token.
 * Safe for HttpOnly cookies and MCP Authorization Bearer tokens — never leaks raw wstoken.
 */
export function sealSessionToken(
  session: Omit<MoodleUserSession, 'iat' | 'exp'>,
  ttlSeconds: number = config.security.sessionTtlSeconds,
  secret: string = config.security.sessionSecret
): { token: string; expiresAt: string; payload: MoodleUserSession } {
  const iat = Date.now();
  const exp = iat + ttlSeconds * 1000;
  const payload: MoodleUserSession = { ...session, iat, exp };

  const key = deriveKey(secret);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const encoded = Buffer.concat([iv, tag, ciphertext]).toString('base64url');
  return {
    token: `${TOKEN_VERSION}.${encoded}`,
    expiresAt: new Date(exp).toISOString(),
    payload,
  };
}

/**
 * Decrypt and validate an opaque session / MCP bearer token.
 */
export function unsealSessionToken(
  rawToken: string,
  secret: string = config.security.sessionSecret
): MoodleUserSession {
  if (!rawToken || typeof rawToken !== 'string') {
    throw new AuthenticationError('Missing session token.', 'missing_token');
  }

  const dotIdx = rawToken.indexOf('.');
  if (dotIdx === -1) {
    throw new AuthenticationError('Malformed session token.', 'invalid_token');
  }

  const version = rawToken.slice(0, dotIdx);
  const encoded = rawToken.slice(dotIdx + 1);
  if (version !== TOKEN_VERSION || !encoded) {
    throw new AuthenticationError('Unsupported session token version.', 'invalid_token');
  }

  try {
    const raw = Buffer.from(encoded, 'base64url');
    if (raw.length <= IV_BYTES + TAG_BYTES) {
      throw new Error('Truncated token');
    }

    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);

    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const payload = JSON.parse(plaintext) as MoodleUserSession;

    if (!payload.uni || !payload.baseUrl || !payload.token || !payload.userid) {
      throw new Error('Incomplete session payload');
    }
    if (typeof payload.exp !== 'number' || Date.now() >= payload.exp) {
      throw new AuthenticationError('Session token has expired. Please log in again.', 'session_expired');
    }

    return payload;
  } catch (err) {
    if (err instanceof AuthenticationError) throw err;
    throw new AuthenticationError('Invalid or tampered session token.', 'invalid_token');
  }
}
