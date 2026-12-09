import { Request, Response, NextFunction } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  skipInTest?: boolean;
}

interface Bucket {
  count: number;
  resetAt: number;
}

function clientIp(req: Request): string {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Lightweight zero-dependency fixed/sliding-window IP rate limiter.
 * Protects login and OAuth endpoints against credential stuffing and abuse.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const skipInTest = options.skipInTest ?? process.env.NODE_ENV === 'test';

  return (req: Request, res: Response, next: NextFunction): void => {
    if (skipInTest) {
      next();
      return;
    }

    const now = Date.now();
    if (buckets.size > 10_000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    const key = `${options.keyPrefix}:${clientIp(req)}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.max - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).contentType('application/problem+json').json({
        type: 'https://lms.sab.ac.lk/mcp/errors/rate-limit-exceeded',
        title: 'TooManyRequests',
        status: 429,
        detail: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    next();
  };
}
