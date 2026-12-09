export interface University {
  id: string;
  name: string;
  short_name: string;
  url: string;
}

export interface UserProfile {
  uni: string;
  university_name: string;
  base_url: string;
  userid: number;
  username: string;
  fullname: string;
  sitename?: string;
}

export interface LoginResponse {
  authenticated: boolean;
  user: UserProfile;
  expires_at: string;
  mcp_token?: string;
}

export interface MeResponse {
  authenticated: boolean;
  user: UserProfile;
  expires_at: string;
}

export interface OAuthRequestContext {
  clientId: string;
  clientName: string;
  redirectUri: string;
  redirectHost: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state?: string;
  scope: string;
  resource?: string;
}

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function mcpEndpoint(): string {
  return `${API_BASE || window.location.origin}/mcp`;
}

/** Fallback list mirroring src/config/universities.ts if /v1/universities cannot be reached yet. */
export const FALLBACK_UNIVERSITIES: University[] = [
  { id: 'susl', name: 'Sabaragamuwa University of Sri Lanka', short_name: 'SUSL', url: 'https://lms.sab.ac.lk' },
  { id: 'uom', name: 'University of Moratuwa', short_name: 'UoM', url: 'https://online.uom.lk' },
  { id: 'ucsc', name: 'University of Colombo School of Computing', short_name: 'UCSC', url: 'https://ugvle.ucsc.cmb.ac.lk' },
  { id: 'pdn', name: 'University of Peradeniya', short_name: 'UoP', url: 'https://feels.pdn.ac.lk' },
  { id: 'sjp', name: 'University of Sri Jayewardenepura', short_name: 'USJ', url: 'https://lms.sjp.ac.lk' },
  { id: 'kln', name: 'University of Kelaniya', short_name: 'UoK', url: 'https://cal.kln.ac.lk' },
  { id: 'ruh', name: 'University of Ruhuna', short_name: 'UoR', url: 'https://lms.ruh.ac.lk' },
  { id: 'wyb', name: 'Wayamba University of Sri Lanka', short_name: 'WUSL', url: 'https://lms.wyb.ac.lk' },
  { id: 'uwu', name: 'Uva Wellassa University', short_name: 'UWU', url: 'https://lms.uwu.ac.lk' },
  { id: 'rjt', name: 'Rajarata University of Sri Lanka', short_name: 'RUSL', url: 'https://lms.rjt.ac.lk' },
];

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new Error('Cannot reach the Moodle MCP gateway. Check your connection and try again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data?.detail || data?.error_description || data?.message || data?.title || `Request failed (${res.status})`
    );
  }
  return data as T;
}

export const authApi = {
  universities: () => apiFetch<{ universities: University[] }>('/v1/universities'),

  login: (
    payload: { uni: string; username: string; password: string } | { uni: string; token: string }
  ) =>
    apiFetch<LoginResponse>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ ...payload, issue_mcp_token: true }),
    }),

  me: () => apiFetch<MeResponse>('/v1/auth/me'),

  logout: () => apiFetch<{ logged_out: boolean }>('/v1/auth/logout', { method: 'POST' }),

  approveOAuth: (
    oauth: OAuthRequestContext,
    auth:
      | { use_existing_session: true }
      | { uni: string; username: string; password: string }
      | { uni: string; token: string }
  ) =>
    apiFetch<{ redirect_url: string }>('/oauth/approve', {
      method: 'POST',
      body: JSON.stringify({
        client_id: oauth.clientId,
        redirect_uri: oauth.redirectUri,
        code_challenge: oauth.codeChallenge,
        code_challenge_method: oauth.codeChallengeMethod,
        state: oauth.state,
        scope: oauth.scope,
        resource: oauth.resource,
        ...auth,
      }),
    }),
};

/** Parse OAuth 2.1 authorization request forwarded by GET /oauth/authorize. */
export function resolveOAuthRequest(): OAuthRequestContext | null {
  const params = new URLSearchParams(window.location.search);
  const clientId = params.get('client_id');
  const redirectUri = params.get('redirect_uri');
  const codeChallenge = params.get('code_challenge');
  if (!clientId || !redirectUri || !codeChallenge) return null;

  let redirectHost = redirectUri;
  try {
    const u = new URL(redirectUri);
    redirectHost = u.host || u.protocol.replace(/:$/, '');
  } catch {
    return null;
  }

  return {
    clientId,
    clientName: params.get('client_name') || redirectHost,
    redirectUri,
    redirectHost,
    codeChallenge,
    codeChallengeMethod: params.get('code_challenge_method') || 'S256',
    state: params.get('state') || undefined,
    scope: params.get('scope') || 'moodle:read',
    resource: params.get('resource') || undefined,
  };
}

export function buildOAuthDenyUrl(oauth: OAuthRequestContext): string {
  const url = new URL(oauth.redirectUri);
  url.searchParams.set('error', 'access_denied');
  url.searchParams.set('error_description', 'User denied the authorization request.');
  if (oauth.state) url.searchParams.set('state', oauth.state);
  return url.toString();
}

/**
 * Validates optional non-OAuth ?redirect= / ?return_to= / ?next= query param.
 * Only permits relative paths ("/foo"), same-origin URLs, or localhost loopback callbacks.
 */
export function resolveSafeRedirect(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('redirect') || params.get('return_to') || params.get('next');
  if (!raw) return null;

  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const sameOrigin = parsed.origin === window.location.origin;
    const isLocalhost =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (sameOrigin || isLocalhost) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}
