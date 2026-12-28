import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { voskNoEval } from './scripts/vite-vosk-noeval';

const apiPort = Number(process.env.PORT ?? 4310);

export default defineConfig({
  // En desarrollo Vite sirve el HTML sin nuestra CSP, asi que el parche solo hace falta al compilar.
  plugins: [react(), voskNoEval()],
  root: '.',
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      '@client': fileURLToPath(new URL('./src/client', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
  build: { outDir: 'dist/client', emptyOutDir: true },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
