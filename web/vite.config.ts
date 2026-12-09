import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/.well-known': 'http://localhost:3000',
      '/oauth': 'http://localhost:3000',
      '/v1': 'http://localhost:3000',
      '/mcp': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
      '/openapi.json': 'http://localhost:3000',
      '/openapi.yaml': 'http://localhost:3000',
    },
  },
});
