import { createApp } from './app.js';
import { config } from './config/index.js';
import { logger } from './monitoring/logger.js';

const app = createApp();

const server = app.listen(config.port, config.host, () => {
  logger.info('moodle-mcp Universal AI Integration Gateway started', {
    port: config.port,
    host: config.host,
    env: config.env,
    moodleUrl: config.moodle.baseUrl,
    mcpEndpoints: ['/mcp', '/mcp/sse', '/mcp/messages', '/mcp/info'],
    openApiEndpoints: [
      '/v1/public-config',
      '/v1/site-info',
      '/v1/courses',
      '/v1/courses/:courseid/contents',
      '/v1/assignments',
      '/v1/upcoming-events',
      '/v1/courses/:courseid/grades',
      '/v1/notifications',
      '/v1/call',
      '/openapi.json',
      '/openapi.yaml',
    ],
    healthEndpoints: ['/health', '/health/ready', '/metrics'],
  });
});

function gracefulShutdown(signal: string) {
  logger.info(`Received ${signal}. Commencing graceful shutdown...`);
  server.close(() => {
    logger.info('HTTP server closed.');
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown due to timeout.');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', { reason: String(reason) });
});
