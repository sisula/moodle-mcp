import { Router, Request, Response } from 'express';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { config } from '../../config/index.js';
import { listUniversities } from '../../config/universities.js';
import { ToolService, defaultToolService } from '../../core/tool-service.js';
import { AppError, AuthenticationError } from '../../domain/errors.js';
import { MoodleUserSession } from '../../domain/types.js';
import { logger } from '../../monitoring/logger.js';
import { authenticateRequest } from '../../security/identity.js';
import { resolvePublicOrigin } from '../oauth/router.js';
import { createMcpServer } from './server-factory.js';
import { McpSessionManager, defaultSessionManager } from './session-manager.js';

function sendHttpError(req: Request, res: Response, err: unknown) {
  if (res.headersSent) return;
  if (err instanceof AuthenticationError) {
    const origin = resolvePublicOrigin(req);
    res.setHeader(
      'WWW-Authenticate',
      `Bearer realm="moodle-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource"`
    );
  }
  if (err instanceof AppError) {
    res.status(err.statusCode).contentType('application/problem+json').json(err.toProblemDetails());
    return;
  }
  res.status(500).json({ error: 'Failed to initialize MCP session' });
}

function jsonRpcMethodNotAllowed(res: Response) {
  res.status(405).setHeader('Allow', 'POST').json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed. This server runs Streamable HTTP in stateless mode: use POST.',
    },
    id: null,
  });
}

export function createMcpRouter(
  toolService: ToolService = defaultToolService,
  sessionManager: McpSessionManager = defaultSessionManager
): Router {
  const router = Router();

  // 1. Streamable HTTP (stateless MCP transport, authenticated per-request via Bearer or Cookie)
  router.post('/mcp', async (req: Request, res: Response) => {
    let session: MoodleUserSession;
    try {
      session = await authenticateRequest(req);
    } catch (err) {
      sendHttpError(req, res, err);
      return;
    }

    const server = createMcpServer(session, toolService);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      logger.error('mcp_streamable_http_error', { error: (err as Error).message });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  router.get('/mcp', (_req, res) => jsonRpcMethodNotAllowed(res));
  router.delete('/mcp', (_req, res) => jsonRpcMethodNotAllowed(res));

  // 2. Legacy SSE transport (backward compatibility)
  router.get('/mcp/sse', async (req: Request, res: Response) => {
    let userSession: MoodleUserSession;
    try {
      userSession = await authenticateRequest(req);
    } catch (err) {
      sendHttpError(req, res, err);
      return;
    }

    const transport = new SSEServerTransport('/mcp/messages', res);
    const sessionId = transport.sessionId;
    sessionManager.registerSession(sessionId, transport);

    res.on('close', () => sessionManager.closeSession(sessionId));

    try {
      const server = createMcpServer(userSession, toolService);
      sessionManager.attachServer(sessionId, server);
      await server.connect(transport);
    } catch (err) {
      sessionManager.closeSession(sessionId);
      sendHttpError(req, res, err);
    }
  });

  router.post('/mcp/messages', async (req: Request, res: Response) => {
    const sessionId = String(req.query.sessionId || '');
    const session = sessionManager.getSession(sessionId);

    if (!session) {
      res.status(404).json({ error: 'MCP session not found or expired.' });
      return;
    }

    sessionManager.touch(session);
    try {
      await session.transport.handlePostMessage(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  });

  // 3. Discovery / info
  router.get('/mcp/info', (_req: Request, res: Response) => {
    res.json({
      service: config.branding.serviceName,
      version: config.branding.version,
      auth: {
        oauthMetadata: '/.well-known/oauth-protected-resource',
        oauthAuthorizationServer: '/.well-known/oauth-authorization-server',
        loginEndpoint: '/v1/auth/login',
        universitiesEndpoint: '/v1/universities',
        supportedUniversities: listUniversities().map((u) => u.id),
        transportsAuth: ['OAuth 2.1 (PKCE + DCR)', 'Authorization: Bearer <mcp_token>', `Cookie: ${config.security.sessionCookieName}`],
      },
      protocols: ['streamable-http', 'mcp-sse'],
      endpoints: {
        streamableHttp: '/mcp',
        sse: '/mcp/sse',
        messages: '/mcp/messages',
      },
      status: 'active',
    });
  });

  return router;
}
