import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev: the signaling server (apps/server) runs on 8080; same-origin in production behind Caddy.
    proxy: {
      '/rooms': 'http://localhost:8080',
      '/ice-config': 'http://localhost:8080',
      '/healthz': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
