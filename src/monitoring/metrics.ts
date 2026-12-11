import client from 'prom-client';
import { Request, Response } from 'express';
import { isCloudflareWorkerRuntime } from '../config/index.js';

export const register = new client.Registry();

if (!isCloudflareWorkerRuntime()) {
  client.collectDefaultMetrics({ register, prefix: 'moodle_' });
}

export const httpRequestDuration = new client.Histogram({
  name: 'moodle_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0],
  registers: [register],
});

export const toolExecutionDuration = new client.Histogram({
  name: 'moodle_tool_execution_duration_seconds',
  help: 'Moodle tool execution duration in seconds',
  labelNames: ['tool_name', 'protocol', 'cache_status'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0],
  registers: [register],
});

export const toolInvocationsTotal = new client.Counter({
  name: 'moodle_tool_invocations_total',
  help: 'Total number of Moodle tool invocations',
  labelNames: ['tool_name', 'protocol'],
  registers: [register],
});

export const cacheOperationsTotal = new client.Counter({
  name: 'moodle_cache_operations_total',
  help: 'Total cache operations (HIT / MISS / BYPASS)',
  labelNames: ['tool_name', 'result'],
  registers: [register],
});

export async function metricsHandler(_req: Request, res: Response) {
  res.setHeader('Content-Type', register.contentType);
  res.send(await register.metrics());
}
