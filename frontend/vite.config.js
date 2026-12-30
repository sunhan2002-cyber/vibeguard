import { defineConfig } from 'vite';

const proxy = { '/api': { target: process.env.VG_API_TARGET || 'http://127.0.0.1:8765' } };

export default defineConfig({
  server: { host: '127.0.0.1', strictPort: true, proxy },
  preview: { host: '127.0.0.1', strictPort: true, proxy },
});
