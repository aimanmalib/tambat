import react from '@vitejs/plugin-react';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import config from './config/tambat.json' with { type: 'json' };
import { shareMetaPlugin } from './tools/share/share-meta.js';

/** Media served as they are (the demo video and its poster, public/media) are copied next to the built app. */
const MEDIA = resolve(import.meta.dirname, 'public/media');
const copyMedia = (): Plugin => ({
  name: 'tambat-copy-media',
  apply: 'build',
  writeBundle(options) {
    if (existsSync(MEDIA)) cpSync(MEDIA, resolve(options.dir ?? 'dist/web', 'media'), { recursive: true });
  },
});

/** Every language file named in config (site.languages), for the head tags. */
const messages = Object.fromEntries(
  config.site.languages.map((l) => [l, JSON.parse(readFileSync(resolve(import.meta.dirname, `lang/${l}.json`), 'utf8'))]),
);

export default defineConfig({
  // shareMetaPlugin: title, description, icons and link-preview tags of index.html, from config and the lang files.
  plugins: [react(), copyMedia(), shareMetaPlugin({ share: config.share, site: config.site, messages })],
  // Files served as they are, such as the event deck (web/public/deck.pdf, made by tools/deck/build.ts).
  publicDir: 'web/public',
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    sourcemap: false,
    // The app, and the badge page other sites frame at /embed/<id> (served by server/embed.ts).
    rollupOptions: { input: { app: resolve(import.meta.dirname, 'index.html'), embed: resolve(import.meta.dirname, 'web/embed.html') } },
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8080', '/healthz': 'http://127.0.0.1:8080', '/embed.js': 'http://127.0.0.1:8080' },
  },
});
