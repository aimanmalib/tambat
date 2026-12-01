/**
 * Sweeping a demo key: every plain BCH coin of one P2PKH address goes to one recipient in a single transaction.
 * Pure logic only (no files, no network): which coins may be spent, the size and fee, the checks on the recipient,
 * and the signed transaction. The command line wrapper is scripts/sweep-key.ts; the design is in
 * docs/decisions/0026-key-sweep.md.
 *
 * Coins that carry a CashToken are never spent: a P2PKH sweep with one plain output would burn the token. Whether a
 * coin carries a token is read from its source transaction, not from the chain server's listing (the reader in
 * src/core/anchor-chain.ts drops the server's token field).
 */
import {
  binToHex,
  cashAddressToLockingBytecode,
  decodeCashAddress,
  decodeTransaction,
  hexToBin,
  type Input,
  type Output,
  type TransactionCommon,
} from '@bitauth/libauth';
import type { Utxo } from '../core/anchor.js';
import { txidOf } from '../core/anchor.js';
import { signP2pkh } from '../core/anchor-sign.js';

/** A coin of the address, read from its source transaction. */
export interface SweepCoin {
  txid: string;
  vout: number;
  satoshis: number;
  /** Block height as the server listed it; 0 or less means not yet in a block. */
  height: number;
  /** True when the output carries a CashToken (fungible amount or NFT). */
  token: boolean;
}

/** Why no sweep is built. Each value is a fixed, public message key: no input text is ever echoed. */
export type SweepRefusal =
  | 'recipient_invalid'
  | 'recipient_network'
  | 'recipient_is_source'
  | 'source_invalid'
  | 'no_coins'
  | 'too_little'
  | 'fee_high'
  | 'size_mismatch';

export interface SweepLimits {
  /** CashAddr prefix the recipient must carry (config.network). */
  network: string;
  /** Satoshis per byte (config anchor.feePerByte). */
  feePerByte: number;
  /** Smallest output the sweep may create (config anchor.dustSats). */
  dustSats: number;
  /** Largest fee the sweep may pay (config anchor.maxFeeSats). */
  maxFeeSats: number;
}

export interface SweepPlan {
  txid: string;
  hex: string;
  /** Plain BCH coins spent, in the order of the inputs. */
  coins: SweepCoin[];
  /** Token coins left alone. */
  tokenCoins: SweepCoin[];
  totalSats: number;
  feeSats: number;
  sendSats: number;
  sizeBytes: number;
}

/** Serialized size of a P2PKH input with a 65-byte Schnorr signature and a compressed key (as in src/core/anchor.ts). */
const P2PKH_INPUT_BYTES = 32 + 4 + 1 + (1 + 65 + 1 + 33) + 4;

/** Bytes of a Bitcoin CompactSize count. */
const countBytes = (n: number): number => (n < 0xfd ? 1 : n <= 0xffff ? 3 : 5);

/** Size in bytes of the signed sweep: `inputs` P2PKH inputs and one output with a locking script of `scriptBytes`. */
export function sweepSize(inputs: number, scriptBytes: number): number {
  return 4 + countBytes(inputs) + inputs * P2PKH_INPUT_BYTES + countBytes(1) + 8 + countBytes(scriptBytes) + scriptBytes + 4;
}

/** Locking bytecode of a recipient: a CashAddr with the network's prefix, P2PKH or P2SH, token-aware or not. */
export function recipientScript(to: string, network: string): Uint8Array | SweepRefusal {
  const address = to.trim().toLowerCase();
  if (!address.includes(':')) return 'recipient_invalid';
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string') return 'recipient_invalid';
  if (decoded.prefix !== network) return 'recipient_network';
  const locking = cashAddressToLockingBytecode(address);
  return typeof locking === 'string' ? 'recipient_invalid' : locking.bytecode;
}

/** Locking bytecode of the source address, which must be a plain P2PKH CashAddr on the network. */
export function sourceScript(from: string, network: string): Uint8Array | SweepRefusal {
  const address = from.trim().toLowerCase();
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string' || decoded.prefix !== network || decoded.type !== 'p2pkh' || decoded.payload.length !== 20) {
    return 'source_invalid';
  }
  const locking = cashAddressToLockingBytecode(address);
  return typeof locking === 'string' ? 'source_invalid' : locking.bytecode;
}

/**
 * Reads one listed coin from its source transaction. The output must exist and pay `source`; its value is taken from
 * the transaction, not from the listing. Returns null when the transaction does not back the listing.
 */
export function coinFromSource(utxo: Utxo, sourceTxHex: string, source: Uint8Array): SweepCoin | null {
  const tx = decodeTransaction(hexToBin(sourceTxHex));
  if (typeof tx === 'string') return null;
  if (txidOf(hexToBin(sourceTxHex)) !== utxo.txid) return null;
  const output = tx.outputs[utxo.vout];
  if (!output || binToHex(output.lockingBytecode) !== binToHex(source)) return null;
  if (output.valueSatoshis !== BigInt(utxo.satoshis)) return null;
  return { txid: utxo.txid, vout: utxo.vout, satoshis: utxo.satoshis, height: utxo.height ?? 0, token: output.token !== undefined };
}

/**
 * Builds and signs the sweep from the coins of the address behind `privateKey`: every coin without a token in, one
 * output of total minus fee to the recipient. Refuses when the recipient is the source, when nothing can be spent,
 * when the fee passes the limit, or when what is left would be dust.
 */
export function planSweep(
  coins: SweepCoin[],
  source: Uint8Array,
  recipient: Uint8Array,
  privateKey: Uint8Array,
  limits: SweepLimits,
): SweepPlan | SweepRefusal {
  if (binToHex(recipient) === binToHex(source)) return 'recipient_is_source';
  const plain = coins.filter((c) => !c.token);
  const tokenCoins = coins.filter((c) => c.token);
  if (plain.length === 0) return 'no_coins';
  const sizeBytes = sweepSize(plain.length, recipient.length);
  const feeSats = Math.ceil(sizeBytes * limits.feePerByte);
  if (feeSats > limits.maxFeeSats) return 'fee_high';
  const totalSats = plain.reduce((sum, c) => sum + c.satoshis, 0);
  const sendSats = totalSats - feeSats;
  if (sendSats < limits.dustSats) return 'too_little';
  const inputs: Input[] = plain.map((c) => ({
    outpointTransactionHash: hexToBin(c.txid),
    outpointIndex: c.vout,
    sequenceNumber: 0xffffffff,
    unlockingBytecode: new Uint8Array(),
  }));
  const outputs: Output[] = [{ lockingBytecode: recipient, valueSatoshis: BigInt(sendSats) }];
  const transaction: TransactionCommon = { version: 2, inputs, outputs, locktime: 0 };
  const sourceOutputs = plain.map((c, i) => ({ ...inputs[i]!, lockingBytecode: source, valueSatoshis: BigInt(c.satoshis) }));
  const encoded = signP2pkh(transaction, sourceOutputs, privateKey);
  if (encoded.length !== sizeBytes) return 'size_mismatch';
  return { txid: txidOf(encoded), hex: binToHex(encoded), coins: plain, tokenCoins, totalSats, feeSats, sendSats, sizeBytes };
}
