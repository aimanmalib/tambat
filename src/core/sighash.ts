/**
 * Signature hash types. A transaction that proves something with its OP_RETURN (an on-chain proof, an anchor commitment
 * or a revocation) only proves it when the signature from the address covers that output.
 */

/**
 * True when a signature with this hash type covers every output: base type SIGHASH_ALL. The ANYONECANPAY and UTXOS flags
 * only change which inputs are covered. NONE covers no output and SINGLE only the one at the input's own index, so with
 * either, anyone holding the signature could reuse it in a transaction whose OP_RETURN says something else, and the
 * transaction would still pass the virtual machine.
 */
export const signsEveryOutput = (hashType: number): boolean => (hashType & 0x1f) === 0x01;
