import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webviewRoot = path.resolve(rootDir, 'src/webview');
const outDir = path.resolve(rootDir, 'dist/webview');

export default defineConfig({
  root: webviewRoot,
  base: './',
  plugins: [tailwindcss(), svelte()],
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: process.env.NODE_ENV !== 'production',
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(webviewRoot, 'main.ts'),
      output: {
        format: 'es',
        entryFileNames: 'webview.js',
        chunkFileNames: 'chunks/[name].js',
        assetFileNames(assetInfo) {
          const isCss = assetInfo.names?.some((name) => name.endsWith('.css')) ?? false;
          if (isCss) {
            return 'webview.css';
          }
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
