import dotenv from 'dotenv';

export function isCloudflareWorkerRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent === 'Cloudflare-Workers'
  );
}

if (!isCloudflareWorkerRuntime()) {
  try {
    dotenv.config({ quiet: true });
  } catch {
    // Ignore when .env or filesystem is unavailable
  }
}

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

function currentEnv(): string {
  return envVar('NODE_ENV') || 'development';
}

function isProd(): boolean {
  return currentEnv() === 'production';
}

function requiredInProduction(name: string, devDefault: string): string {
  const value = envVar(name);
  if (value) return value;
  if (isProd()) {
    throw new Error(`Missing required environment variable ${name} in production.`);
  }
  return devDefault;
}

export const config = {
  get env() {
    return currentEnv();
  },
  get isProduction() {
    return isProd();
  },
  get port() {
    return parseInt(envVar('PORT') || '3000', 10);
  },
  get host() {
    return envVar('HOST') || '0.0.0.0';
  },

  moodle: {
    get defaultUni() {
      return (envVar('DEFAULT_UNI') || 'susl').toLowerCase();
    },
    get baseUrl() {
      return (envVar('MOODLE_URL') || 'https://lms.sab.ac.lk').replace(/\/+$/, '');
    },
    get service() {
      return envVar('MOODLE_SERVICE') || 'moodle_mobile_app';
    },
    get username() {
      return envVar('MOODLE_USERNAME');
    },
    get password() {
      return envVar('MOODLE_PASSWORD');
    },
    get token() {
      return envVar('MOODLE_TOKEN');
    },
    get timeoutMs() {
      return parseInt(envVar('MOODLE_TIMEOUT_MS') || '20000', 10);
    },
  },

  security: {
    // 32-byte key material (derived via SHA-256) used to encrypt session cookies & MCP bearer tokens
    get sessionSecret() {
      return requiredInProduction(
        'SESSION_SECRET',
        'dev-only-moodle-mcp-session-secret-change-in-production'
      );
    },
    get sessionCookieName() {
      return envVar('SESSION_COOKIE_NAME') || 'moodle_session';
    },
    get sessionTtlSeconds() {
      return parseInt(envVar('SESSION_TTL_SECONDS') || String(7 * 24 * 60 * 60), 10);
    },
    get corsOrigins() {
      return parseList(
        envVar('CORS_ORIGINS') ??
          (isProd() ? '' : 'http://localhost:5173,http://localhost:3000,http://localhost:3001')
      );
    },
    // In production, arbitrary Moodle wsfunction calls are disabled by default
    get enableRawWsCall() {
      const raw = envVar('ENABLE_RAW_WS_CALL');
      return raw ? raw === 'true' : !isProd();
    },
    // Allow .env single-user fallback only outside production when explicitly enabled
    get allowEnvFallbackAuth() {
      return !isProd() && envVar('ALLOW_ENV_FALLBACK_AUTH') === 'true';
    },
  },

  branding: {
    source: 'moodle-mcp',
    serviceName: 'moodle-mcp',
    version: '1.1.0',
    get publicApiUrl() {
      return envVar('PUBLIC_API_URL') || 'http://localhost:3000';
    },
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
