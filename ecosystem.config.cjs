// PM2 process file (CommonJS: package.json is "type": "module", PM2 loads this via require()).
module.exports = {
  apps: [
    {
      name: 'moodle-mcp-gateway',
      script: './dist/server.js',
      instances: process.env.PM2_INSTANCES || 2,
      exec_mode: 'cluster',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 1000,
      min_uptime: '10s',
      max_memory_restart: '500M',
      kill_timeout: 10000, // matches the 10s graceful shutdown in server.ts
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        HOST: '0.0.0.0',
      },
      env_development: {
        NODE_ENV: 'development',
        PORT: 3000,
      },
    },
  ],
};
