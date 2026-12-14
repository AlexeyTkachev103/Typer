import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const privatePaths = [
  '**/private/**',
  '**/.typer-import-*/**',
  '**/data/**',
  '**/.runtime/**',
];

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      // Keep Vite's defaults and block private data, backups, and staged copies.
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', ...privatePaths],
    },
    watch: { ignored: privatePaths },
    proxy: { '/api': { target: 'http://127.0.0.1:3000', ws: true } },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/@codemirror/') || id.includes('/@lezer/'))
            return 'editor';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/')
          )
            return 'react';
          if (id.includes('/zod/')) return 'validation';
        },
      },
    },
  },
});
