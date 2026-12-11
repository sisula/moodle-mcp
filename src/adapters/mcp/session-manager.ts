import { isCloudflareWorkerRuntime } from '../../config/index.js';

export interface McpSession {
  sessionId: string;
  createdAt: number;
  lastActiveAt: number;
  transport: any;
  server?: any;
}

export const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
export const MAX_SESSION_AGE_MS = 60 * 60 * 1000;

export class McpSessionManager {
  private readonly sessions = new Map<string, McpSession>();

  constructor() {
    if (!isCloudflareWorkerRuntime()) {
      setInterval(() => this.cleanupExpiredSessions(), 60_000).unref();
    }
  }

  registerSession(sessionId: string, transport: any): McpSession {
    if (this.sessions.size > 100) {
      this.cleanupExpiredSessions();
    }
    const now = Date.now();
    const session: McpSession = {
      sessionId,
      createdAt: now,
      lastActiveAt: now,
      transport,
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  attachServer(sessionId: string, server: any): void {
    const session = this.sessions.get(sessionId);
    if (session) session.server = server;
  }

  getSession(sessionId: string): McpSession | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;

    const now = Date.now();
    if (now - session.lastActiveAt > IDLE_TIMEOUT_MS || now - session.createdAt > MAX_SESSION_AGE_MS) {
      this.closeSession(sessionId);
      return undefined;
    }
    return session;
  }

  touch(session: McpSession): void {
    session.lastActiveAt = Date.now();
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    try {
      if (session.transport && typeof session.transport.close === 'function') {
        session.transport.close();
      }
    } catch {
      // Ignore close errors
    }
  }

  private cleanupExpiredSessions(): void {
    const now = Date.now();
    for (const [sessionId, session] of this.sessions.entries()) {
      if (now - session.lastActiveAt > IDLE_TIMEOUT_MS || now - session.createdAt > MAX_SESSION_AGE_MS) {
        this.closeSession(sessionId);
      }
    }
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }
}

export const defaultSessionManager = new McpSessionManager();
