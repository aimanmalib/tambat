import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * The one-file key sweep: scripts/sweep-key.ts and every package it imports end up in dist-sweep/sweep-key.min.mjs, so
 * it runs with Node 22 alone (no node_modules). Minified: no module path comments, so the bytes do not depend on where
 * the packages are installed. Same input, same bytes (see tests/sweep-build.test.ts).
 */
export default defineConfig({
  root: import.meta.dirname,
  logLevel: 'warn',
  publicDir: false,
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(import.meta.dirname, 'scripts/sweep-key.ts'),
    outDir: resolve(import.meta.dirname, 'dist-sweep'),
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
    target: 'node22',
    copyPublicDir: false,
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: {
        format: 'es',
        entryFileNames: 'sweep-key.min.mjs',
        codeSplitting: false,
        postBanner: '/*! Built from scripts/sweep-key.ts with npm run build:sweep. Bundled packages keep their own licenses (package-lock.json). */',
      },
    },
  },
});
