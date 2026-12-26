import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  build: {
    outDir: path.resolve(__dirname, '../src/Jellyfin.Plugin.OnAir/Web'),
    emptyOutDir: true,
    cssCodeSplit: false,
    sourcemap: false,
    minify: 'esbuild',
    lib: {
      entry: path.resolve(__dirname, 'src/main.ts'),
      name: 'OnAirJellyfin',
      formats: ['iife'],
      fileName: () => 'client.js',
    },
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith('.css')) || assetInfo.name?.endsWith('.css')) {
            return 'client.css';
          }
          return '[name][extname]';
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/**/*.test.ts'],
  },
});
