import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateBip39Mnemonic } from '@bitauth/libauth';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { keysFromPhrase } from '../src/core/paytaca.js';
import { buildSweep, SWEEP_ENTRY, SWEEP_FILE } from '../scripts/build-sweep.js';

const repo = join(import.meta.dirname, '..');
const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tambat-sweep-'));
  dirs.push(dir);
  return dir;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Runs the bundle from a folder with nothing else in it: no node_modules, no repo, no config file, no outside env. */
const runAlone = (argv: string[], env: Record<string, string> = {}) => {
  const dir = tempDir();
  for (const name of [SWEEP_ENTRY, SWEEP_FILE]) copyFileSync(join(repo, 'dist-sweep', name), join(dir, name));
  return spawnSync(process.execPath, [SWEEP_ENTRY, ...argv], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30_000,
    env: { PATH: '/usr/bin:/bin', HOME: dir, ...env },
  });
};

describe('one-file key sweep build', () => {
  it('is reproducible and the tracked file is the current build', async () => {
    const first = await buildSweep(tempDir());
    const second = await buildSweep(tempDir());
    expect(second.sha256).toBe(first.sha256);
    for (const name of [SWEEP_FILE, SWEEP_ENTRY]) {
      const fresh = readFileSync(join(first.file, '..', name));
      expect(readFileSync(join(repo, 'dist-sweep', name)).equals(fresh), `dist-sweep/${name} is stale: run npm run build:sweep`).toBe(true);
    }
    const tracked = join(repo, 'dist-sweep', SWEEP_FILE);
    expect(readFileSync(`${tracked}.sha256`, 'utf8')).toBe(`${first.sha256}  ${SWEEP_FILE}\n`);
    // A public file: no build machine path ends up inside it.
    expect(readFileSync(first.file, 'utf8')).not.toContain(repo);
  }, 180_000);

  it('runs with Node alone: usage, then a refusal before any chain call', () => {
    const usage = runAlone([]);
    expect(usage.status).toBe(2);
    expect(usage.stdout).toBe('');
    expect(usage.stderr).toMatch(/^usage: sweep-key --key <file>/);

    const dir = tempDir();
    const keyFile = join(dir, 'keys.json');
    const phrase = generateBip39Mnemonic();
    writeFileSync(keyFile, JSON.stringify({ phrase }), { mode: 0o600 });
    const other = keysFromPhrase(generateBip39Mnemonic(), config.network).address;
    const to = keysFromPhrase(generateBip39Mnemonic(), config.network).address;
    const own = keysFromPhrase(phrase, config.network).address;
    const refused = runAlone(['--key', keyFile, '--to', to, '--from', other, '--dry-run']);
    expect(refused.status).toBe(3);
    expect(refused.stdout).toBe('');
    const fixed = 'refused: the key does not control the --from address; it controls';
    expect(refused.stderr).toBe(`${fixed} ${own}\n`);
    // Some BIP39 words ("address", "control") are also words of the fixed message: only the rest can leak.
    const fixedWords = new Set(fixed.match(/[a-z]+/g));
    for (const word of phrase.split(' ').filter((w) => !fixedWords.has(w))) {
      expect(refused.stderr).not.toMatch(new RegExp(`\\b${word}\\b`));
    }
  }, 60_000);

  it('runs with Node alone: the live switch decides before the key file is opened', () => {
    // The key path does not exist: "key file cannot be read" proves the switch let the run through to the key,
    // and a switch refusal proves the file was never opened.
    const missing = join(tempDir(), 'missing', 'keys.json');
    const from = keysFromPhrase(generateBip39Mnemonic(), config.network).address;
    const to = keysFromPhrase(generateBip39Mnemonic(), config.network).address;
    const argv = ['--key', missing, '--to', to, '--from', from];
    const cases: [string[], Record<string, string>, string][] = [
      [[], {}, 'refused: a live sweep needs TAMBAT_SAPU_HIDUP=1; no key was read (use the dry run to see the plan)\n'],
      [['--dry-run'], { TAMBAT_SAPU_KERING: '1', TAMBAT_SAPU_HIDUP: '1' }, 'refused: TAMBAT_SAPU_KERING is set, so no key is read and nothing is sent\n'],
      [[], { TAMBAT_SAPU_KERING: '1', TAMBAT_SAPU_HIDUP: '1' }, 'refused: TAMBAT_SAPU_KERING is set, so no key is read and nothing is sent\n'],
      [['--cuba'], {}, 'key file cannot be read\n'],
      [[], { TAMBAT_SAPU_HIDUP: '1' }, 'key file cannot be read\n'],
    ];
    for (const [extra, env, stderr] of cases) {
      const r = runAlone([...argv, ...extra], env);
      expect([r.status, r.stdout, r.stderr], `${extra.join(' ')} ${JSON.stringify(env)}`).toEqual([3, '', stderr]);
    }
  }, 60_000);
});
