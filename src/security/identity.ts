import { Request } from 'express';
import { config } from '../config/index.js';
import { getUniversity } from '../config/universities.js';
import { defaultMoodleClient } from '../data/index.js';
import { AuthenticationError } from '../domain/errors.js';
import { MoodleUserSession } from '../domain/types.js';
import { unsealSessionToken } from './session-crypto.js';

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name) {
      try {
        cookies[name] = decodeURIComponent(val);
      } catch {
        cookies[name] = val;
      }
    }
  }
  return cookies;
}

function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim();
}

let cachedEnvSession: MoodleUserSession | null = null;

async function resolveEnvFallbackSession(): Promise<MoodleUserSession> {
  if (cachedEnvSession) return cachedEnvSession;

  const token = await defaultMoodleClient.ensureToken();
  const info = await defaultMoodleClient.getSiteInfo();
  const uniCfg = getUniversity(config.moodle.defaultUni);

  cachedEnvSession = {
    uni: uniCfg?.id ?? config.moodle.defaultUni,
    universityName: uniCfg?.name ?? String(info.sitename || 'Moodle LMS'),
    baseUrl: defaultMoodleClient.baseUrl,
    service: defaultMoodleClient.service,
    userid: Number(info.userid),
    username: String(info.username ?? ''),
    fullname: String(info.fullname ?? ''),
    token,
    iat: Date.now(),
    exp: Date.now() + config.security.sessionTtlSeconds * 1000,
  };
  return cachedEnvSession;
}

/**
 * Resolve the authenticated Moodle user session for any HTTP or MCP request.
 * Priority:
 *   1. Authorization: Bearer <sealed_mcp_token>
 *   2. HttpOnly Cookie: moodle_session=<sealed_session_token>
 *   3. Optional dev-only .env fallback (ALLOW_ENV_FALLBACK_AUTH=true, disabled in production)
 */
export async function authenticateRequest(
  req: Request,
  options: { allowEnvFallback?: boolean } = {}
): Promise<MoodleUserSession> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    return unsealSessionToken(bearer);
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[config.security.sessionCookieName];
  if (cookieToken) {
    return unsealSessionToken(cookieToken);
  }

  const allowFallback = options.allowEnvFallback ?? config.security.allowEnvFallbackAuth;
  if (allowFallback && !config.isProduction) {
    return resolveEnvFallbackSession();
  }

  throw new AuthenticationError(
    'Authentication required. Log in via POST /v1/auth/login with your university, username, and password, or provide an Authorization: Bearer <mcp_token> header.',
    'authentication_required'
  );
}
