import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { mockApi } from './mock/mockApi.ts';

export default defineConfig(({ command, mode }) => {
  // `npm run dev:mock` serves fake API data for UI work without the backend.
  // It is a dev-server middleware outside src/, so it can never reach dist/.
  const useMock = command === 'serve' && mode === 'mock';
  return {
    base: '/',
    plugins: [react(), ...(useMock ? [mockApi()] : [])],
    worker: { format: 'es' },
    server: {
      port: 5173,
      strictPort: true,
      proxy: useMock ? undefined : { '/api': 'http://127.0.0.1:8000' },
    },
    // MapLibre is a single large dependency; it gets its own long-cacheable chunk.
    build: {
      outDir: 'dist',
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks: (id: string) => (id.includes('node_modules/maplibre-gl') ? 'maplibre' : undefined),
        },
      },
    },
  };
});
