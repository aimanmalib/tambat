/**
 * Sweeping a demo key, against a fake chain only. The phrase is generated here, the key file is temporary, and every
 * signed input is checked with libauth's BCH virtual machine. Every line printed by every test is checked for the
 * phrase, the WIF and the private key hex.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  binToHex,
  cashAddressToLockingBytecode,
  createVirtualMachineBCH,
  decodeTransaction,
  encodeCashAddress,
  encodePrivateKeyWif,
  encodeTransaction,
  generateBip39Mnemonic,
  hash160,
  hexToBin,
  type Output,
} from '@bitauth/libauth';
import { config } from '../src/config.js';
import { txidOf } from '../src/core/anchor.js';
import { scripthashOf, type ChainSource } from '../src/core/anchor-chain.js';
import { keysFromPhrase } from '../src/core/paytaca.js';
import { sweepSize } from '../src/node/sweep.js';
import { main, readKeyFile, USAGE } from '../scripts/sweep-key.js';
import { fakeSource, type FakeChain, type FakeChainTx } from './fake-fulcrum.js';

/** A fresh phrase none of whose words appears in the sweep's own source text, so the leak check below is exact. */
function freshPhrase(): string {
  const files = ['../scripts/sweep-key.ts', '../src/node/sweep.ts', '../src/node/live-switch.ts'];
  const source = files.map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n').toLowerCase();
  const vocabulary = new Set(source.match(/[a-z]+/g));
  for (;;) {
    const phrase = generateBip39Mnemonic();
    if (phrase.split(' ').every((w) => !vocabulary.has(w))) return phrase;
  }
}

const phrase = freshPhrase();
const keys = keysFromPhrase(phrase, config.network);
const recipientKeys = keysFromPhrase(generateBip39Mnemonic(), config.network);
const to = recipientKeys.address;
const sourceScript = (cashAddressToLockingBytecode(keys.address) as { bytecode: Uint8Array }).bytecode;
const words = phrase.split(' ');
const secrets = [encodePrivateKeyWif(keys.bchPrivateKey, 'mainnet'), binToHex(keys.bchPrivateKey)];

/** A transaction paying `outputs`, made distinct by `salt`. */
function funding(outputs: Output[], salt: number, height = 950_000): FakeChainTx {
  const hex = binToHex(
    encodeTransaction({
      version: 2,
      inputs: [{ outpointTransactionHash: new Uint8Array(32).fill(salt), outpointIndex: 0, sequenceNumber: 0xffffffff, unlockingBytecode: new Uint8Array() }],
      outputs,
      locktime: 0,
    }),
  );
  return { hex, txid: txidOf(hexToBin(hex)), height };
}

const plain = (sats: number): Output => ({ lockingBytecode: sourceScript, valueSatoshis: BigInt(sats) });
const withToken = (sats: number): Output => ({ ...plain(sats), token: { amount: 1000n, category: new Uint8Array(32).fill(0xaa) } });

/** A fake chain where the source address holds one coin per output of each given transaction. */
function chainOf(txs: FakeChainTx[]): FakeChain {
  const unspent = txs.flatMap((t) => {
    const tx = decodeTransaction(hexToBin(t.hex));
    if (typeof tx === 'string') throw new Error(tx);
    return tx.outputs.map((o, i) => ({ tx_hash: t.txid, tx_pos: i, value: Number(o.valueSatoshis), height: t.height }));
  });
  const hash = scripthashOf(keys.address);
  return { history: { [hash]: txs }, headers: {}, unspent: { [hash]: unspent } };
}

interface Run {
  rc: number;
  stdout: string;
  stderr: string;
  sent: string[];
  opened: number;
  keyReads: number;
}

const printed: string[] = [];
let dir: string;
let keyFile: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tambat-sweep-'));
  keyFile = join(dir, 'keys.json');
  writeFileSync(keyFile, JSON.stringify({ phrase }), { mode: 0o600 });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs the command against `data`. `reply` stands in for the server's answer to a broadcast. */
async function run(
  argv: string[],
  data: FakeChain,
  reply: (hex: string) => string = (hex) => txidOf(hexToBin(hex)),
  env: Record<string, string> | null = { TAMBAT_SAPU_HIDUP: '1' },
): Promise<Run> {
  const result: Run = { rc: -1, stdout: '', stderr: '', sent: [], opened: 0, keyReads: 0 };
  const source: ChainSource = {
    ...fakeSource(data),
    send: async (hex) => {
      result.sent.push(hex);
      return reply(hex);
    },
  };
  result.rc = await main(argv, {
    openChain: async () => {
      result.opened += 1;
      return source;
    },
    readKeyFile: (file) => {
      result.keyReads += 1;
      return readKeyFile(file);
    },
    out: (t) => (result.stdout += t),
    err: (t) => (result.stderr += `${t}\n`),
    // null: no env given, so the command reads process.env (where the test config sets the dry switch).
    ...(env ? { env } : {}),
  });
  printed.push(result.stdout, result.stderr);
  return result;
}

const args = (extra: string[] = [], from = keys.address, recipient = to) => ['--key', keyFile, '--to', recipient, '--from', from, ...extra];

/** Checks every input of a signed sweep with the BCH virtual machine. */
function verifyWithVm(hex: string, coins: { satoshis: number }[]) {
  const transaction = decodeTransaction(hexToBin(hex));
  if (typeof transaction === 'string') throw new Error(transaction);
  const sourceOutputs = transaction.inputs.map((input, i) => ({ ...input, lockingBytecode: sourceScript, valueSatoshis: BigInt(coins[i]!.satoshis) }));
  expect(createVirtualMachineBCH().verify({ transaction, sourceOutputs })).toBe(true);
  return transaction;
}

afterAll(() => {
  const all = printed.join('\n').toLowerCase();
  expect(printed.length).toBeGreaterThan(20);
  for (const secret of secrets) expect(all.includes(secret.toLowerCase())).toBe(false);
  // Phrase words are short ("act", "ten"), so they are compared as whole tokens: a random address or txid in the
  // output may contain one by chance, a leaked phrase prints them as tokens.
  const tokens = new Set(all.match(/[a-z0-9]+/g));
  for (const word of words) expect(tokens.has(word), 'a phrase word was printed').toBe(false);
});

describe('sweep a demo key: refusals before the chain is read', () => {
  it('refuses when the key does not control the --from address, without opening the chain', async () => {
    const r = await run(args([], recipientKeys.address, keys.address), chainOf([funding([plain(5000)], 1)]));
    expect(r.rc).toBe(3);
    expect(r.stderr).toBe(`refused: the key does not control the --from address; it controls ${keys.address}\n`);
    expect([r.stdout, r.sent.length, r.opened]).toEqual(['', 0, 0]);
  });

  it('refuses an invalid recipient, one on another network, and the source itself', async () => {
    const data = chainOf([funding([plain(5000)], 1)]);
    const testnet = encodeCashAddress({ prefix: 'bchtest', type: 'p2pkh', payload: hash160(recipientKeys.bchPublicKey) }).address;
    const cases: [string, RegExp][] = [
      ['not-an-address', /not a valid CashAddr/],
      [to.slice(0, -1) + (to.endsWith('q') ? 'p' : 'q'), /not a valid CashAddr/],
      [testnet, /another network/],
      [keys.address, /is the source address/],
    ];
    for (const [recipient, message] of cases) {
      const r = await run(args([], keys.address, recipient), data);
      expect(r.rc).toBe(3);
      expect(r.stderr).toMatch(message);
      expect([r.stdout, r.sent.length, r.opened]).toEqual(['', 0, 0]);
    }
  });

  it('prints the usage and exits 2 on missing, unknown or repeated arguments', async () => {
    const data = chainOf([]);
    for (const argv of [[], ['--key', keyFile], [...args(), '--broadcast'], [...args(), '--to', to], ['--key']]) {
      const r = await run(argv, data);
      expect(r.rc).toBe(2);
      expect(r.stderr.trim()).toBe(USAGE);
      expect([r.stdout, r.opened]).toEqual(['', 0]);
    }
  });

  it('never prints the content of a broken key file, whatever is wrong with it', async () => {
    const broken = [`{"phrase": "${phrase}",`, `phrase: ${phrase}`, JSON.stringify({ phrase: phrase.split(' ') }), JSON.stringify({ seed: phrase }), 'null'];
    for (const content of broken) {
      writeFileSync(keyFile, content);
      const r = await run(args(), chainOf([funding([plain(5000)], 1)]));
      expect(r.rc).toBe(3);
      expect(r.stderr).toMatch(/^key file (is not valid JSON|has no phrase)\n$/);
      for (const word of phrase.split(' ')) expect(`${r.stdout}${r.stderr}`).not.toContain(word);
      expect([r.stdout, r.opened]).toEqual(['', 0]);
    }
    rmSync(keyFile);
    const missing = await run(args(), chainOf([]));
    expect([missing.rc, missing.stderr]).toEqual([3, 'key file cannot be read\n']);
  });
});

describe('sweep a demo key: dry run', () => {
  it('prints coins, total, fee and amount for --dry-run and --cuba alike, and sends nothing', async () => {
    const data = chainOf([funding([plain(3000), plain(1683)], 1), funding([withToken(1000)], 2)]);
    const dry = await run(args(['--dry-run']), data);
    const cuba = await run(args(['--cuba']), data);
    expect(dry.stdout).toBe(cuba.stdout);
    for (const r of [dry, cuba]) expect([r.rc, r.sent.length]).toEqual([0, 0]);
    const summary = JSON.parse(dry.stdout) as Record<string, unknown>;
    const fee = sweepSize(2, 25) * config.anchor.feePerByte;
    expect(summary).toMatchObject({ from: keys.address, to, totalSats: 4683, feeSats: fee, sendSats: 4683 - fee, sent: false });
    expect(summary.coins).toHaveLength(2);
    expect(summary.tokenCoins).toEqual([{ outpoint: `${data.history[scripthashOf(keys.address)]![1]!.txid}:0`, sats: 1000, height: 950_000 }]);
    expect(dry.stderr).toMatch(/left alone: 1 coin\(s\) carrying a CashToken/);
  });
});

describe('sweep a demo key: sending', () => {
  it('sends one transaction spending every plain coin to the recipient, each input valid in the BCH VM', async () => {
    const txs = [funding([plain(3000), plain(1683)], 1), funding([plain(900)], 2, 0)];
    const r = await run(args(), chainOf(txs));
    expect([r.rc, r.sent.length]).toEqual([0, 1]);
    const tx = verifyWithVm(r.sent[0]!, [{ satoshis: 3000 }, { satoshis: 1683 }, { satoshis: 900 }]);
    expect(tx.inputs.map((i) => `${binToHex(i.outpointTransactionHash)}:${i.outpointIndex}`)).toEqual([`${txs[0]!.txid}:0`, `${txs[0]!.txid}:1`, `${txs[1]!.txid}:0`]);
    expect(tx.outputs).toHaveLength(1);
    expect(binToHex(tx.outputs[0]!.lockingBytecode)).toBe(binToHex((cashAddressToLockingBytecode(to) as { bytecode: Uint8Array }).bytecode));
    const size = hexToBin(r.sent[0]!).length;
    expect(size).toBe(sweepSize(3, 25));
    expect(tx.outputs[0]!.valueSatoshis).toBe(BigInt(5583 - size * config.anchor.feePerByte));
    expect(r.stdout).toBe(`${txidOf(hexToBin(r.sent[0]!))}\n`);
    expect(r.stderr).toBe('');
  });

  it('leaves coins that carry a token unspent and says so on stderr', async () => {
    const txs = [funding([withToken(1000), plain(4000)], 1)];
    const r = await run(args(), chainOf(txs));
    expect([r.rc, r.sent.length]).toEqual([0, 1]);
    const tx = verifyWithVm(r.sent[0]!, [{ satoshis: 4000 }]);
    expect(tx.inputs.map((i) => i.outpointIndex)).toEqual([1]);
    expect(tx.outputs.every((o) => o.token === undefined)).toBe(true);
    expect(r.stderr).toBe(`left alone: 1 coin(s) carrying a CashToken: ${txs[0]!.txid}:0\n`);
  });

  it('accepts a P2SH or token-aware recipient on the same network', async () => {
    const p2sh = encodeCashAddress({ prefix: config.network, type: 'p2sh', payload: new Uint8Array(20).fill(7) }).address;
    const tokenAware = encodeCashAddress({ prefix: config.network, type: 'p2pkhWithTokens', payload: hash160(recipientKeys.bchPublicKey) }).address;
    for (const recipient of [p2sh, tokenAware]) {
      const r = await run(args([], keys.address, recipient), chainOf([funding([plain(5000)], 1)]));
      expect([r.rc, r.sent.length]).toEqual([0, 1]);
      verifyWithVm(r.sent[0]!, [{ satoshis: 5000 }]);
    }
  });

  it('prints nothing on stdout when the server reports another txid or refuses the transaction', async () => {
    const data = chainOf([funding([plain(5000)], 1)]);
    const other = await run(args(), data, () => 'ab'.repeat(32));
    expect([other.rc, other.stdout, other.sent.length]).toEqual([1, '', 1]);
    expect(other.stderr).toMatch(/reported a different txid/);
    const thrown = await run(args(), data, () => {
      throw new Error(`rejected ${phrase}`);
    });
    expect([thrown.rc, thrown.stdout, thrown.sent.length]).toEqual([1, '', 1]);
    expect(thrown.stderr).toBe('the chain server did not accept the transaction\n');
  });
});

describe('sweep a demo key: refusals after reading the coins', () => {
  it('refuses when nothing plain is left, when the output would be dust, or when the fee passes the limit', async () => {
    let tooMany = 1;
    while (sweepSize(tooMany, 25) * config.anchor.feePerByte <= config.anchor.maxFeeSats) tooMany += 1;
    const cases: [FakeChainTx[], RegExp][] = [
      [[], /no plain BCH coins/],
      [[funding([withToken(9000)], 1)], /no plain BCH coins/],
      [[funding([plain(config.anchor.dustSats + sweepSize(1, 25) - 1)], 1)], /do not cover the fee/],
      [[funding(Array.from({ length: tooMany }, () => plain(5000)), 1)], /pass the configured limit/],
    ];
    for (const [txs, message] of cases) {
      const r = await run(args(), chainOf(txs));
      expect(r.rc).toBe(3);
      expect(r.stderr).toMatch(message);
      expect([r.stdout, r.sent.length]).toEqual(['', 0]);
    }
  });

  it('refuses a listed coin that its source transaction does not back', async () => {
    const tx = funding([plain(5000)], 1);
    const data = chainOf([tx]);
    data.unspent![scripthashOf(keys.address)]![0]!.value = 6000;
    const r = await run(args(), data);
    expect([r.rc, r.stdout, r.sent.length]).toEqual([1, '', 0]);
    expect(r.stderr).toBe(`the source transaction does not back coin ${tx.txid}:0\n`);
  });

  it('fails without printing the cause when no chain server answers', async () => {
    const result = { out: '', err: '' };
    const rc = await main(args(), {
      openChain: async () => {
        throw new Error(`down ${phrase}`);
      },
      readKeyFile,
      out: (t) => (result.out += t),
      err: (t) => (result.err += t),
      env: { TAMBAT_SAPU_HIDUP: '1' },
    });
    printed.push(result.out, result.err);
    expect([rc, result.out, result.err]).toEqual([1, '', 'no chain server answered']);
  });
});

describe('sweep a demo key: the live switch, before the key file is read', () => {
  const live = 'refused: a live sweep needs TAMBAT_SAPU_HIDUP=1; no key was read (use the dry run to see the plan)\n';
  const dry = 'refused: TAMBAT_SAPU_KERING is set, so no key is read and nothing is sent\n';
  const data = () => chainOf([funding([plain(5000)], 1)]);

  it('refuses a live run without TAMBAT_SAPU_HIDUP=1, reading no key and opening no chain', async () => {
    for (const env of [{}, { TAMBAT_SAPU_HIDUP: '' }, { TAMBAT_SAPU_HIDUP: 'true' }, { TAMBAT_SAPU_HIDUP: '0' }]) {
      const r = await run(args(), data(), undefined, env);
      expect([r.rc, r.stdout, r.stderr]).toEqual([3, '', live]);
      expect([r.keyReads, r.opened, r.sent.length]).toEqual([0, 0, 0]);
    }
  });

  it('refuses every mode while TAMBAT_SAPU_KERING is set, even with TAMBAT_SAPU_HIDUP=1', async () => {
    for (const extra of [[], ['--dry-run'], ['--cuba']]) {
      const r = await run(args(extra), data(), undefined, { TAMBAT_SAPU_KERING: '1', TAMBAT_SAPU_HIDUP: '1' });
      expect([r.rc, r.stdout, r.stderr]).toEqual([3, '', dry]);
      expect([r.keyReads, r.opened, r.sent.length]).toEqual([0, 0, 0]);
    }
  });

  it('reads process.env when no environment is passed: the test config sets the dry switch', async () => {
    expect(process.env.TAMBAT_SAPU_KERING).toBe('1');
    for (const extra of [[], ['--dry-run']]) {
      const r = await run(args(extra), data(), undefined, null);
      expect([r.rc, r.stdout, r.stderr]).toEqual([3, '', dry]);
      expect([r.keyReads, r.opened, r.sent.length]).toEqual([0, 0, 0]);
    }
  });

  it('a dry run needs no live switch and prints the plan as before', async () => {
    const r = await run(args(['--dry-run']), data(), undefined, {});
    expect(r.rc).toBe(0);
    expect([r.keyReads, r.opened, r.sent.length]).toEqual([1, 1, 0]);
    expect(JSON.parse(r.stdout)).toMatchObject({ from: keys.address, to, totalSats: 5000, sent: false });
  });

  it('a usage error stays exit 2 before the switch is looked at', async () => {
    const r = await run(['--key', keyFile], data(), undefined, {});
    expect([r.rc, r.stdout, r.stderr, r.keyReads]).toEqual([2, '', `${USAGE}\n`, 0]);
  });
});
