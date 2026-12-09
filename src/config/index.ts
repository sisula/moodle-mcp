import dotenv from 'dotenv';

dotenv.config({ quiet: true });

function envVar(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function parseList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const env = envVar('NODE_ENV') || 'development';
const isProduction = env === 'production';

function requiredInProduction(name: string, devDefault: string): string {
  const value = envVar(name);
  if (value) return value;
  if (isProduction) {
    throw new Error(`Missing required environment variable ${name} in production.`);
  }
  return devDefault;
}

export const config = {
  env,
  isProduction,
  port: parseInt(envVar('PORT') || '3000', 10),
  host: envVar('HOST') || '0.0.0.0',

  moodle: {
    defaultUni: (envVar('DEFAULT_UNI') || 'susl').toLowerCase(),
    baseUrl: (envVar('MOODLE_URL') || 'https://lms.sab.ac.lk').replace(/\/+$/, ''),
    service: envVar('MOODLE_SERVICE') || 'moodle_mobile_app',
    username: envVar('MOODLE_USERNAME'),
    password: envVar('MOODLE_PASSWORD'),
    token: envVar('MOODLE_TOKEN'),
    timeoutMs: parseInt(envVar('MOODLE_TIMEOUT_MS') || '20000', 10),
  },

  security: {
    // 32-byte key material (derived via SHA-256) used to encrypt session cookies & MCP bearer tokens
    sessionSecret: requiredInProduction(
      'SESSION_SECRET',
      'dev-only-moodle-mcp-session-secret-change-in-production'
    ),
    sessionCookieName: envVar('SESSION_COOKIE_NAME') || 'moodle_session',
    sessionTtlSeconds: parseInt(envVar('SESSION_TTL_SECONDS') || String(7 * 24 * 60 * 60), 10),
    corsOrigins: parseList(envVar('CORS_ORIGINS') ?? (isProduction ? '' : 'http://localhost:5173,http://localhost:3000,http://localhost:3001')),
    // In production, arbitrary Moodle wsfunction calls are disabled by default
    enableRawWsCall: envVar('ENABLE_RAW_WS_CALL')
      ? envVar('ENABLE_RAW_WS_CALL') === 'true'
      : !isProduction,
    // Allow .env single-user fallback only outside production when explicitly enabled
    allowEnvFallbackAuth: !isProduction && envVar('ALLOW_ENV_FALLBACK_AUTH') === 'true',
  },

  branding: {
    source: 'moodle-mcp',
    serviceName: 'moodle-mcp',
    version: '1.1.0',
    publicApiUrl: envVar('PUBLIC_API_URL') || 'http://localhost:3000',
  },

  cache: {
    publicConfigTtlSeconds: 600,
    siteInfoTtlSeconds: 300,
    coursesTtlSeconds: 180,
    courseContentsTtlSeconds: 180,
    assignmentsTtlSeconds: 120,
    upcomingEventsTtlSeconds: 120,
    gradesTtlSeconds: 120,
    notificationsTtlSeconds: 60,
  },
};
