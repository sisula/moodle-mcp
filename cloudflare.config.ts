import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'moodle-mcp',
    entrypoint: './src/worker.ts',
    compatibilityDate: '2026-12-10',
    compatibilityFlags: ['nodejs_compat'],
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'single-page-application',
      runWorkerFirst: [
        '/.well-known/*',
        '/oauth/*',
        '/v1/*',
        '/mcp',
        '/mcp/*',
        '/openapi.json',
        '/openapi.yaml',
        '/health',
        '/health/*',
        '/metrics',
      ],
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
    env: {
      NODE_ENV: bindings.text('production'),
      DEFAULT_UNI: bindings.text('susl'),
      ENABLE_RAW_WS_CALL: bindings.text('false'),
      MOODLE_TIMEOUT_MS: bindings.text('20000'),
      SESSION_SECRET: bindings.secret(),
    },
  },
});
