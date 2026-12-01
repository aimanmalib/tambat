/**
 * Builds the one-file key sweep and prints its SHA-256: dist-sweep/sweep-key.min.mjs (the code, every package inside)
 * and dist-sweep/sweep-key.mjs (the entry point callers run, two lines). Both are tracked, so a scheduled run needs
 * Node 22 and nothing else; anyone can run `npm run build:sweep` on the same commit and compare.
 * Usage: tsx scripts/build-sweep.ts [outDir]
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

export const SWEEP_FILE = 'sweep-key.min.mjs';
export const SWEEP_ENTRY = 'sweep-key.mjs';
const ENTRY_SOURCE = `// Entry point of the key sweep (docs/SWEEP.md). Built by npm run build:sweep; the code is in ${SWEEP_FILE}.
import { run } from './${SWEEP_FILE}';
process.exitCode = await run(process.argv.slice(2));
`;

export async function buildSweep(outDir = resolve(import.meta.dirname, '..', 'dist-sweep')): Promise<{ file: string; sha256: string }> {
  // Vite takes NODE_ENV from the environment when it is set (vitest sets it to "test"); the tracked file is the production build.
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({
      configFile: resolve(import.meta.dirname, '..', 'vite.sweep.config.ts'),
      mode: 'production',
      logLevel: 'warn',
      build: { outDir, emptyOutDir: true },
    });
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
  const file = resolve(outDir, SWEEP_FILE);
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(`${file}.sha256`, `${sha256}  ${SWEEP_FILE}\n`);
  writeFileSync(resolve(outDir, SWEEP_ENTRY), ENTRY_SOURCE);
  return { file, sha256 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { file, sha256 } = await buildSweep(process.argv[2] ? resolve(process.argv[2]) : undefined);
  console.log(`${sha256}  ${file.split('/').pop()}`);
}
