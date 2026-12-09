import { Router, Request, Response, NextFunction } from 'express';
import { config } from '../../config/index.js';
import { ToolService, defaultToolService } from '../../core/tool-service.js';
import { authenticateRequest } from '../../security/identity.js';
import {
  isValidRedirectUri,
  resolveAuthorizedClient,
  sealAuthCode,
  sealOAuthClient,
  sealRefreshToken,
  unsealAuthCode,
  unsealRefreshToken,
  verifyPkceS256,
} from '../../security/oauth-crypto.js';
import { createRateLimiter } from '../../security/rate-limit.js';
import { sealSessionToken } from '../../security/session-crypto.js';

/** Derive external origin cleanly behind Nginx / Cloudflare Tunnel or local Vite proxy. */
export function resolvePublicOrigin(req: Request): string {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.get('host');

  if (host) {
    const proto = forwardedProto || req.protocol || 'http';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return config.branding.publicApiUrl.replace(/\/+$/, '');
}

/** Single-use authorization code replay guard (bounded in-memory TTL store). */
class UsedCodeStore {
  private used = new Map<string, number>();

  consume(jti: string, expMs: number): boolean {
    const now = Date.now();
    if (this.used.size > 2000) {
      for (const [k, exp] of this.used.entries()) {
        if (exp <= now) this.used.delete(k);
      }
    }
    if (this.used.has(jti)) return false;
    this.used.set(jti, expMs);
    return true;
  }
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(config.security.sessionCookieName, token, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: config.security.sessionTtlSeconds * 1000,
  });
}

function appendRedirectParams(baseUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(baseUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, v);
  }
  return url.toString();
}

export function createOAuthRouter(toolService: ToolService = defaultToolService): Router {
  const router = Router();
  const usedCodes = new UsedCodeStore();
  const authRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'oauth-auth' });
  const tokenRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'oauth-token' });

  // 1. RFC 9728 — OAuth 2.0 Protected Resource Metadata (root + /mcp path variants)
  const protectedResourceHandler = (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.json({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: ['moodle:read'],
      resource_name: 'Moodle MCP Gateway',
    });
  };
  router.get('/.well-known/oauth-protected-resource', protectedResourceHandler);
  router.get('/.well-known/oauth-protected-resource/mcp', protectedResourceHandler);

  // 2. RFC 8414 — OAuth 2.0 Authorization Server Metadata
  const authServerMetadataHandler = (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      scopes_supported: ['moodle:read'],
    });
  };
  router.get('/.well-known/oauth-authorization-server', authServerMetadataHandler);
  router.get('/.well-known/openid-configuration', authServerMetadataHandler);

  // 3. RFC 7591 — Dynamic Client Registration (used automatically by Claude, ChatGPT, Cursor, mcp-remote)
  router.post('/oauth/register', authRateLimit, (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawRedirects = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    const redirectUris = rawRedirects
      .map((u) => (typeof u === 'string' ? u.trim() : ''))
      .filter((u) => isValidRedirectUri(u));

    if (redirectUris.length === 0) {
      res.status(400).json({
        error: 'invalid_redirect_uri',
        error_description: 'At least one valid https://, localhost, or native app redirect_uri is required.',
      });
      return;
    }

    const clientName =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 80)
        : 'MCP Client';

    const clientId = sealOAuthClient(clientName, redirectUris);

    res.status(201).json({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  // 4. OAuth 2.1 Authorization Endpoint — redirects browser to our React Auth Portal UI
  router.get('/oauth/authorize', (req: Request, res: Response) => {
    const responseType = String(req.query.response_type || '');
    const clientId = String(req.query.client_id || '');
    const redirectUri = String(req.query.redirect_uri || '');
    const codeChallenge = String(req.query.code_challenge || '');
    const codeChallengeMethod = String(req.query.code_challenge_method || 'S256');
    const state = req.query.state ? String(req.query.state) : '';
    const scope = req.query.scope ? String(req.query.scope) : 'moodle:read';
    const resource = req.query.resource ? String(req.query.resource) : '';

    const clientCheck = resolveAuthorizedClient(clientId, redirectUri);
    if (!clientCheck.valid) {
      res.status(400).json({
        error: 'invalid_request',
        error_description: 'Unrecognized client_id or unauthorized redirect_uri.',
      });
      return;
    }

    if (responseType !== 'code') {
      res.redirect(
        302,
        appendRedirectParams(redirectUri, {
          error: 'unsupported_response_type',
          error_description: 'Only response_type=code is supported.',
          state,
        })
      );
      return;
    }

    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      res.redirect(
        302,
        appendRedirectParams(redirectUri, {
          error: 'invalid_request',
          error_description: 'PKCE code_challenge with code_challenge_method=S256 is required.',
          state,
        })
      );
      return;
    }

    const uiUrl = new URL('/', resolvePublicOrigin(req));
    uiUrl.searchParams.set('oauth', '1');
    uiUrl.searchParams.set('client_id', clientId);
    uiUrl.searchParams.set('client_name', clientCheck.clientName);
    uiUrl.searchParams.set('redirect_uri', redirectUri);
    uiUrl.searchParams.set('code_challenge', codeChallenge);
    uiUrl.searchParams.set('code_challenge_method', 'S256');
    uiUrl.searchParams.set('scope', scope);
    if (state) uiUrl.searchParams.set('state', state);
    if (resource) uiUrl.searchParams.set('resource', resource);

    res.redirect(302, uiUrl.toString());
  });

  // 5. Internal Approval Endpoint called by our Auth Portal UI after Moodle verification (or existing session)
  router.post('/oauth/approve', authRateLimit, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const clientId = String(body.client_id || '');
      const redirectUri = String(body.redirect_uri || '');
      const codeChallenge = String(body.code_challenge || '');
      const codeChallengeMethod = String(body.code_challenge_method || 'S256');
      const state = typeof body.state === 'string' ? body.state : undefined;
      const scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim() : 'moodle:read';
      const resource = typeof body.resource === 'string' && body.resource.trim() ? body.resource.trim() : undefined;
      const useExistingSession = body.use_existing_session === true;

      const clientCheck = resolveAuthorizedClient(clientId, redirectUri);
      if (!clientCheck.valid || !codeChallenge || codeChallengeMethod !== 'S256') {
        res.status(400).json({
          error: 'invalid_request',
          detail: 'Invalid OAuth authorization parameters.',
        });
        return;
      }

      let sessionData: {
        uni: string;
        universityName: string;
        baseUrl: string;
        service: string;
        userid: number;
        username: string;
        fullname: string;
        token: string;
      };

      if (useExistingSession) {
        const existing = await authenticateRequest(req, { allowEnvFallback: false });
        sessionData = {
          uni: existing.uni,
          universityName: existing.universityName,
          baseUrl: existing.baseUrl,
          service: existing.service,
          userid: existing.userid,
          username: existing.username,
          fullname: existing.fullname,
          token: existing.token,
        };
      } else {
        const loginPayload: Record<string, unknown> = {
          uni: body.uni,
          issue_mcp_token: false,
        };
        if (body.token) {
          loginPayload.token = body.token;
        } else {
          loginPayload.username = body.username;
          loginPayload.password = body.password;
        }

        const loginResult = await toolService.login(loginPayload);
        sessionData = loginResult.sessionData;

        // Also establish the browser's HttpOnly session cookie for future one-click approvals
        const sealedCookie = sealSessionToken(sessionData);
        setSessionCookie(res, sealedCookie.token);
      }

      const code = sealAuthCode({
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope,
        resource,
        session: sessionData,
      });

      const redirectUrl = appendRedirectParams(redirectUri, { code, state });
      res.json({ redirect_url: redirectUrl });
    } catch (err) {
      next(err);
    }
  });

  // 6. OAuth 2.1 Token Exchange Endpoint (authorization_code + PKCE S256 & refresh_token)
  router.post('/oauth/token', tokenRateLimit, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    const body = (req.body ?? {}) as Record<string, unknown>;
    const grantType = String(body.grant_type || '');
    const clientId = body.client_id ? String(body.client_id) : '';

    if (grantType === 'refresh_token') {
      const rawRefresh = String(body.refresh_token || '');
      const payload = unsealRefreshToken(rawRefresh);
      if (!payload) {
        res.status(400).json({
          error: 'invalid_grant',
          error_description: 'Refresh token is invalid or expired.',
        });
        return;
      }
      if (clientId && payload.client_id !== clientId) {
        res.status(400).json({
          error: 'invalid_client',
          error_description: 'client_id mismatch.',
        });
        return;
      }

      const sealed = sealSessionToken(payload.session);
      const nextRefresh = sealRefreshToken({
        client_id: payload.client_id,
        scope: payload.scope,
        session: payload.session,
      });

      res.status(200).json({
        access_token: sealed.token,
        refresh_token: nextRefresh,
        token_type: 'Bearer',
        expires_in: config.security.sessionTtlSeconds,
        scope: payload.scope || 'moodle:read',
      });
      return;
    }

    if (grantType !== 'authorization_code') {
      res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Only authorization_code and refresh_token grants are supported.',
      });
      return;
    }

    const code = String(body.code || '');
    const redirectUri = String(body.redirect_uri || '');
    const codeVerifier = String(body.code_verifier || '');

    const payload = unsealAuthCode(code);
    if (!payload) {
      res.status(400).json({
        error: 'invalid_grant',
        error_description: 'Authorization code is invalid or expired.',
      });
      return;
    }

    if (!usedCodes.consume(payload.jti, payload.exp)) {
      res.status(400).json({
        error: 'invalid_grant',
        error_description: 'Authorization code has already been used.',
      });
      return;
    }

    if (payload.redirect_uri !== redirectUri) {
      res.status(400).json({
        error: 'invalid_grant',
        error_description: 'redirect_uri mismatch.',
      });
      return;
    }

    if (clientId && payload.client_id !== clientId) {
      res.status(400).json({
        error: 'invalid_client',
        error_description: 'client_id mismatch.',
      });
      return;
    }

    if (!verifyPkceS256(codeVerifier, payload.code_challenge)) {
      res.status(400).json({
        error: 'invalid_grant',
        error_description: 'PKCE code_verifier verification failed.',
      });
      return;
    }

    const sealed = sealSessionToken(payload.session);
    const refreshToken = sealRefreshToken({
      client_id: payload.client_id,
      scope: payload.scope || 'moodle:read',
      session: payload.session,
    });

    res.status(200).json({
      access_token: sealed.token,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: config.security.sessionTtlSeconds,
      scope: payload.scope || 'moodle:read',
    });
  });

  return router;
}
