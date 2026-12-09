import { Request, Response } from 'express';
import { config } from '../config/index.js';
import { listUniversities } from '../config/universities.js';

export async function livenessHandler(_req: Request, res: Response) {
  res.json({
    status: 'healthy',
    service: config.branding.serviceName,
    version: config.branding.version,
    uptime_seconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}

export async function readinessHandler(_req: Request, res: Response) {
  const universities = listUniversities();
  const hasSessionSecret = Boolean(config.security.sessionSecret);
  const isReady = universities.length > 0 && hasSessionSecret;

  res.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'degraded',
    dependencies: {
      auth_mode: 'multi_university_per_user',
      universities_configured: universities.length,
      session_crypto: hasSessionSecret ? 'configured' : 'missing',
    },
    timestamp: new Date().toISOString(),
  });
}
