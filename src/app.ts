import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { config } from './config/index.js';
import { createMcpRouter } from './adapters/mcp/router.js';
import { createOAuthRouter } from './adapters/oauth/router.js';
import { createAuthRouter } from './adapters/openapi/auth-router.js';
import { createOpenApiRouter } from './adapters/openapi/router.js';
import { problemDetailsErrorHandler } from './adapters/openapi/problem-details.js';
import { livenessHandler, readinessHandler } from './monitoring/health.js';
import { httpRequestDuration, metricsHandler } from './monitoring/metrics.js';
import { ToolService, defaultToolService } from './core/tool-service.js';

export function createApp(toolService: ToolService = defaultToolService): Express {
  const app = express();
  app.set('trust proxy', true);

  // Origin-restricted CORS with credentials for HttpOnly frontend cookies
  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const allowedOrigins = config.security.corsOrigins;
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim();
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const sameOrigin = host ? `${proto}://${host}` : '';

      // Non-browser clients (curl, server-to-server, MCP clients) send no Origin header
      const isAllowed =
        !origin ||
        origin === sameOrigin ||
        allowedOrigins.includes(origin) ||
        allowedOrigins.includes('*');

      callback(null, { origin: isAllowed, credentials: true });
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Golden Signals latency tracking
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationSeconds = (Date.now() - start) / 1000;
      const route = req.route ? req.route.path : req.path;
      httpRequestDuration.observe(
        { method: req.method, route, status_code: res.statusCode },
        durationSeconds
      );
    });
    next();
  });

  // Health and Metrics endpoints
  app.get('/health', livenessHandler);
  app.get('/health/ready', readinessHandler);
  app.get('/metrics', metricsHandler);

  // MCP OAuth 2.1 Discovery, DCR, PKCE Authorization & Token Routes (/.well-known/*, /oauth/*)
  app.use(createOAuthRouter(toolService));

  // Customized Multi-University Auth Routes (/v1/universities, /v1/auth/*)
  app.use(createAuthRouter(toolService));

  // MCP Adapter Routes (/mcp, /mcp/sse, /mcp/messages, /mcp/info)
  app.use(createMcpRouter(toolService));

  // OpenAPI / REST Adapter Routes (/v1/*, /openapi.json, /openapi.yaml)
  app.use(createOpenApiRouter(toolService));

  // 404 handler for undefined routes
  app.use((req: Request, res: Response) => {
    res.status(404).contentType('application/problem+json').json({
      type: 'https://lms.sab.ac.lk/mcp/errors/not-found',
      title: 'NotFound',
      status: 404,
      detail: `The requested path '${req.path}' does not exist on this gateway.`,
      instance: req.originalUrl,
    });
  });

  // RFC 7807 Problem Details Error Handler
  app.use(problemDetailsErrorHandler);

  return app;
}
