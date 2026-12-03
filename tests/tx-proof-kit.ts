/**
 * Shared test kit for on-chain proofs: a proof transaction signed with the public test phrase, and a fake chain server
 * holding given transactions. Nothing is sent anywhere.
 */
import {
  binToHex,
  cashAddressToLockingBytecode,
  decodeTransaction,
  encodeDataPush,
  encodeTransaction,
  generateSigningSerializationBCH,
  hash256,
  hexToBin,
  secp256k1,
  type CompilationContextBCH,
  type Output,
} from '@bitauth/libauth';
import { buildAnchorTransaction, txidOf } from '../src/core/anchor.js';
import type { ChainServer } from '../src/core/chain-quorum.js';
import { proofOutput, type TxEvidence } from '../src/core/tx-proof.js';
import { signP2pkh } from './anchor-wallet.js';
import { keys } from './helpers.js';

/** A transaction from `from` that carries `output` (default: the proof for `npub`), signed with the test phrase. */
export function proofTx(npub: string, output: Uint8Array = proofOutput(npub), from = keys) {
  const locking = cashAddressToLockingBytecode(from.address);
  if (typeof locking === 'string') throw new Error(locking);
  const funding = encodeTransaction({
    version: 2,
    inputs: [{ outpointTransactionHash: hexToBin('11'.repeat(32)), outpointIndex: 0, sequenceNumber: 0xffffffff, unlockingBytecode: new Uint8Array() }],
    outputs: [{ lockingBytecode: locking.bytecode, valueSatoshis: 5000n }],
    locktime: 0,
  });
  const fundingId = txidOf(funding);
  const unsigned = buildAnchorTransaction(from.address, [{ txid: fundingId, vout: 0, satoshis: 5000 }], { pubkey: '00'.repeat(32), eventId: '00'.repeat(32) });
  unsigned.transaction.outputs[0] = { lockingBytecode: output, valueSatoshis: 0n };
  const signed = signP2pkh(unsigned.transaction, unsigned.sourceOutputs, from.bchPrivateKey);
  return { txid: txidOf(signed), evidence: { raw: binToHex(signed), sources: { [fundingId]: binToHex(funding) } } };
}

/**
 * A one-input transaction signed again for `privateKey` with signature hash type `hashType`, over the output it spends.
 * Wallets sign `SIGHASH_ALL`. `NONE` leaves the OP_RETURN unsigned; `SINGLE` signs only the output at the input's index,
 * which in these one-input transactions is the OP_RETURN, and is refused anyway (ADR 0027). The tests check both.
 */
export function resignWithHashType(raw: Uint8Array, spent: Output, privateKey: Uint8Array, hashType: number): Uint8Array {
  const tx = decodeTransaction(raw);
  if (typeof tx === 'string') throw new Error(tx);
  const context = { inputIndex: 0, sourceOutputs: [spent], transaction: tx } as unknown as CompilationContextBCH;
  const digest = hash256(generateSigningSerializationBCH(context, { coveredBytecode: spent.lockingBytecode, signingSerializationType: Uint8Array.of(hashType) }));
  const schnorr = secp256k1.signMessageHashSchnorr(privateKey, digest);
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey);
  if (typeof schnorr === 'string' || typeof publicKey === 'string') throw new Error('proof kit: signing failed');
  const unlocking = Uint8Array.from([...encodeDataPush(Uint8Array.from([...schnorr, hashType])), ...encodeDataPush(publicKey)]);
  return encodeTransaction({ ...tx, inputs: [{ ...tx.inputs[0]!, unlockingBytecode: unlocking }] });
}

/** The proof from `proofTx` signed again with another hash type: the same funding output, so only the signature differs. */
export function proofTxWithHashType(npub: string, hashType: number) {
  const base = proofTx(npub);
  const funding = decodeTransaction(hexToBin(Object.values(base.evidence.sources)[0] ?? ''));
  if (typeof funding === 'string') throw new Error(funding);
  const raw = resignWithHashType(hexToBin(base.evidence.raw), funding.outputs[0]!, keys.bchPrivateKey, hashType);
  return { txid: txidOf(raw), evidence: { raw: binToHex(raw), sources: base.evidence.sources } };
}

const NOT_FOUND = 'daemon error: No such mempool or blockchain transaction.';
export function server(name: string, txs: Record<string, string>): ChainServer {
  return {
    name,
    open: async () => ({
      history: async () => [],
      header: async () => '',
      unspent: async () => [],
      transaction: async (id: string) => {
        const hex = txs[id];
        if (!hex) throw new Error(NOT_FOUND);
        return hex;
      },
      close: async () => undefined,
    }),
  };
}
export const holding = (e: TxEvidence): Record<string, string> => ({ ...e.sources, [hashOf(e)]: e.raw });
export const hashOf = (e: TxEvidence): string => txidOf(hexToBin(e.raw));

