/**
 * Sweep a demo key: send every plain BCH coin of its address to one recipient in a single P2PKH transaction.
 *   sweep-key --key <file> --to <cashaddr> --from <cashaddr> [--dry-run]
 * The key file holds `{ "phrase": "..." }` (BIP39, first receiving key m/44'/145'/0'/0/0, as a phrase wallet uses).
 * `--from` must be the address that key controls, or nothing is read from the chain. `--dry-run` (alias `--cuba`)
 * prints the coins, total, fee and amount as JSON and sends nothing. Without it the transaction is sent through the
 * configured chain servers and stdout is exactly `<txid>\n`.
 * Before the key file is read: TAMBAT_SAPU_KERING set refuses in every mode, and a live run needs TAMBAT_SAPU_HIDUP=1
 * (src/node/live-switch.ts, docs/decisions/0029-live-switch.md).
 * Exit codes: 0 done, 1 chain or send failure, 2 usage, 3 refused (nothing sent; also a refusal by the switch).
 * Errors are fixed messages: no phrase, key, file content or library message is ever printed (docs/SWEEP.md).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { binToHex } from '@bitauth/libauth';
import { config } from '../src/config.js';
import { electrumChain, scripthashOf, type ChainSource, type OpenChain } from '../src/core/anchor-chain.js';
import { keysFromPhrase } from '../src/core/paytaca.js';
import { SWEEP_SWITCH, switchRefusal } from '../src/node/live-switch.js';
import { coinFromSource, planSweep, recipientScript, sourceScript, type SweepCoin, type SweepLimits, type SweepRefusal } from '../src/node/sweep.js';

export interface SweepDeps {
  openChain: OpenChain;
  /** Returns the phrase in a key file; throws SweepError with a fixed message otherwise. */
  readKeyFile: (file: string) => string;
  out: (text: string) => void;
  err: (text: string) => void;
  limits?: SweepLimits;
  /** The environment the live switch reads; defaults to process.env. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** An error whose message is fixed text, safe to print. */
export class SweepError extends Error {
  constructor(
    message: string,
    readonly code: number = 1,
  ) {
    super(message);
  }
}

export const USAGE = 'usage: sweep-key --key <file> --to <cashaddr> --from <cashaddr> [--dry-run | --cuba]';

const REFUSALS: Record<SweepRefusal, string> = {
  recipient_invalid: 'the recipient is not a valid CashAddr',
  recipient_network: 'the recipient is on another network',
  recipient_is_source: 'the recipient is the source address',
  source_invalid: 'the source is not a P2PKH CashAddr on this network',
  no_coins: 'the address has no plain BCH coins to sweep',
  too_little: 'the coins do not cover the fee and a non-dust output',
  fee_high: 'the fee would pass the configured limit',
  size_mismatch: 'the signed transaction is not the expected size',
};

const refuse = (reason: SweepRefusal): SweepError => new SweepError(`refused: ${REFUSALS[reason]}`, 3);

/** Reads `{ "phrase": "..." }`. Every failure is a fixed message: the JSON parser's own message quotes the file. */
export function readKeyFile(file: string): string {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new SweepError('key file cannot be read', 3);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SweepError('key file is not valid JSON', 3);
  }
  const phrase = (parsed as { phrase?: unknown } | null)?.phrase;
  if (typeof phrase !== 'string' || phrase.trim() === '') throw new SweepError('key file has no phrase', 3);
  return phrase;
}

interface Args {
  key: string;
  to: string;
  from: string;
  dryRun: boolean;
}

export function parseArgs(argv: string[]): Args | null {
  const values: Record<string, string> = {};
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--dry-run' || a === '--cuba') dryRun = true;
    else if ((a === '--key' || a === '--to' || a === '--from') && argv[i + 1] !== undefined && !(a.slice(2) in values)) values[a.slice(2)] = argv[++i]!;
    else return null;
  }
  const { key, to, from } = values;
  return key && to && from ? { key, to, from, dryRun } : null;
}

const limitsFromConfig = (): SweepLimits => ({
  network: config.network,
  feePerByte: config.anchor.feePerByte,
  dustSats: config.anchor.dustSats,
  maxFeeSats: config.anchor.maxFeeSats,
});

const outpoint = (c: SweepCoin) => `${c.txid}:${c.vout}`;

/**
 * Runs the command. Returns the exit code; prints only fixed messages and public values. The live switch is checked
 * here, before `sweep` reads the key file or opens the chain.
 */
export async function main(argv: string[], deps: SweepDeps): Promise<number> {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }
  const refusal = switchRefusal(SWEEP_SWITCH, !args.dryRun, deps.env ?? process.env);
  if (refusal) {
    deps.err(refusal);
    return 3;
  }
  try {
    return await sweep(args, deps, deps.limits ?? limitsFromConfig());
  } catch (e) {
    deps.err(e instanceof SweepError ? e.message : 'unexpected error');
    return e instanceof SweepError ? e.code : 1;
  }
}

/** Every coin of the address with its token flag, read from each coin's source transaction. */
async function readCoins(chain: ChainSource, address: string, source: Uint8Array): Promise<SweepCoin[]> {
  let listed;
  try {
    listed = await chain.unspent(scripthashOf(address));
  } catch {
    throw new SweepError('could not list the coins of the address');
  }
  const coins: SweepCoin[] = [];
  for (const utxo of listed) {
    let hex: string;
    try {
      hex = await chain.transaction(utxo.txid);
    } catch {
      throw new SweepError(`could not read the source transaction of ${utxo.txid}:${utxo.vout}`);
    }
    const coin = coinFromSource(utxo, hex, source);
    if (!coin) throw new SweepError(`the source transaction does not back coin ${utxo.txid}:${utxo.vout}`);
    coins.push(coin);
  }
  return coins;
}

async function sweep(args: Args, deps: SweepDeps, limits: SweepLimits): Promise<number> {
  const source = sourceScript(args.from, limits.network);
  if (typeof source === 'string') throw refuse(source);
  const recipient = recipientScript(args.to, limits.network);
  if (typeof recipient === 'string') throw refuse(recipient);
  if (binToHex(recipient) === binToHex(source)) throw refuse('recipient_is_source');
  const phrase = deps.readKeyFile(args.key);
  let keys;
  try {
    keys = keysFromPhrase(phrase, limits.network as typeof config.network);
  } catch {
    throw new SweepError('key file phrase is not a valid BIP39 phrase', 3);
  }
  const from = args.from.trim().toLowerCase();
  // The address a key controls is public, so naming it tells the caller which key file is which without revealing the key.
  if (keys.address !== from) throw new SweepError(`refused: the key does not control the --from address; it controls ${keys.address}`, 3);
  let chain: ChainSource;
  try {
    chain = await deps.openChain();
  } catch {
    throw new SweepError('no chain server answered');
  }
  try {
    const coins = await readCoins(chain, from, source);
    const tokenCoins = coins.filter((c) => c.token);
    if (tokenCoins.length > 0) deps.err(`left alone: ${tokenCoins.length} coin(s) carrying a CashToken: ${tokenCoins.map(outpoint).join(' ')}`);
    const plan = planSweep(coins, source, recipient, keys.bchPrivateKey, limits);
    if (typeof plan === 'string') throw refuse(plan);
    if (args.dryRun) {
      const coin = (c: SweepCoin) => ({ outpoint: outpoint(c), sats: c.satoshis, height: c.height });
      const summary = {
        from,
        to: args.to.trim().toLowerCase(),
        coins: plan.coins.map(coin),
        tokenCoins: plan.tokenCoins.map(coin),
        totalSats: plan.totalSats,
        sizeBytes: plan.sizeBytes,
        feeSats: plan.feeSats,
        sendSats: plan.sendSats,
        txid: plan.txid,
        sent: false,
      };
      deps.out(`${JSON.stringify(summary, null, 2)}\n`);
      return 0;
    }
    if (!chain.send) throw new SweepError('the chain server connection cannot send transactions');
    let reported: string;
    try {
      reported = await chain.send(plan.hex);
    } catch {
      throw new SweepError('the chain server did not accept the transaction');
    }
    if (reported !== plan.txid) throw new SweepError('the chain server reported a different txid');
    deps.out(`${plan.txid}\n`);
    return 0;
  } finally {
    await chain.close().catch(() => undefined);
  }
}

/** True when this module is the program Node was started with (also inside the one-file build, under any path). */
function isEntry(): boolean {
  try {
    return process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

/** Runs the command with the configured chain servers and the process streams. The one-file build's entry calls this. */
export function run(argv: string[]): Promise<number> {
  return main(argv, {
    openChain: electrumChain(),
    readKeyFile,
    out: (t) => process.stdout.write(t),
    err: (t) => process.stderr.write(`${t}\n`),
  });
}

if (isEntry()) process.exitCode = await run(process.argv.slice(2));
