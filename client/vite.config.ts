import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    // The web build is served by the API under /stub/. The iOS build (`vite build --mode ios`)
    // sets VITE_BASE=/ because Capacitor serves it from the app bundle root.
    base: env.VITE_BASE || '/stub/',
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/media': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
        '/og': {
          target: 'http://localhost:3001',
          changeOrigin: true,
        },
      },
    },
  };
});
