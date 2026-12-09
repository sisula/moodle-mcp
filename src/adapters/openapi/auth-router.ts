import { Router, Request, Response, NextFunction } from 'express';
import { config } from '../../config/index.js';
import { listUniversities } from '../../config/universities.js';
import { ToolService, defaultToolService } from '../../core/tool-service.js';
import { authenticateRequest } from '../../security/identity.js';
import { createRateLimiter } from '../../security/rate-limit.js';
import { sealSessionToken } from '../../security/session-crypto.js';

function setSessionCookie(res: Response, token: string): void {
  res.cookie(config.security.sessionCookieName, token, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: config.security.sessionTtlSeconds * 1000,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(config.security.sessionCookieName, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
  });
}

export function createAuthRouter(toolService: ToolService = defaultToolService): Router {
  const router = Router();
  const loginRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, keyPrefix: 'auth-login' });

  // Public university allowlist for frontend login dropdown
  router.get('/v1/universities', (_req: Request, res: Response) => {
    res.json({
      universities: listUniversities().map((u) => ({
        id: u.id,
        name: u.name,
        short_name: u.shortName,
        url: u.url,
      })),
    });
  });

  // Customized login: uni + username + password (or uni + security token)
  router.post('/v1/auth/login', loginRateLimit, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { user, sessionData, issueMcpToken } = await toolService.login(req.body);
      const sealed = sealSessionToken(sessionData);

      setSessionCookie(res, sealed.token);

      res.json({
        authenticated: true,
        user,
        expires_at: sealed.expiresAt,
        ...(issueMcpToken ? { mcp_token: sealed.token } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  // Current authenticated session profile (never returns raw Moodle wstoken)
  router.get('/v1/auth/me', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await authenticateRequest(req);
      res.json({
        authenticated: true,
        user: {
          uni: session.uni,
          university_name: session.universityName,
          base_url: session.baseUrl,
          userid: session.userid,
          username: session.username,
          fullname: session.fullname,
        },
        expires_at: new Date(session.exp).toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  // Clear HttpOnly session cookie
  router.post('/v1/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ authenticated: false, logged_out: true });
  });

  return router;
}
