import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const nodeEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export default defineConfig({
  base: nodeEnv.VITE_PUBLIC_BASE || './',
  plugins: [react()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    target: 'es2022',
    minify: 'esbuild',
    cssMinify: true,
    commonjsOptions: {
      include: [/node_modules/, /agy-daddy-plugin-pet/],
    },
    sourcemap: nodeEnv.VITE_SOURCEMAP === 'true',
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'react-vendor';
          }
          if (id.includes('/src/i18n/locales/')) {
            const normalized = id.replace(/\\/g, '/');
            const filename = normalized.slice(normalized.lastIndexOf('/') + 1);
            const base = filename.replace(/\.[^.]+$/, '');
            if (base && base !== 'en' && base !== 'catalog') {
              return `locale-${base}`;
            }
            return undefined;
          }
          if (
            id.includes('/src/host-admin/HostAdminModal') ||
            id.includes('/src/host-admin/SchemaSettingsForm')
          ) {
            return 'host-admin';
          }
          if (id.includes('/src/dock/')) {
            return 'dock';
          }
          if (id.includes('/src/pet/')) {
            return 'pet';
          }
          return undefined;
        }
      }
    }
  },
  server: {
    host: '127.0.0.1',
    port: 5173
  }
});
