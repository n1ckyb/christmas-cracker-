import { defineConfig } from 'vite';

export default defineConfig({
  build: { outDir: 'dist/client', emptyOutDir: true },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        configure(proxy) {
          // Keep the API's same-origin check intact across the local dev proxy.
          proxy.on('proxyReq', (forwarded, original) => {
            const origin = original.headers.origin;
            if (origin && new URL(origin).host === original.headers.host) forwarded.setHeader('Origin', 'http://127.0.0.1:3001');
          });
        },
      },
    },
  },
});
