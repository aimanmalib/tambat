# 0027: An on-chain proof's input must sign every output

Status: accepted. Tightens [0021](0021-tx-proof.md), [0008](0008-optional-bch-anchor.md) and [0013](0013-revoke-by-transaction.md).

## Context

A `tx:<txid>` proof passes when an input spends from the claimed address, the whole transaction passes the BCH virtual
machine, and an OP_RETURN output carries the verification text for the author's npub. The virtual machine checks each
signature against the parts of the transaction its hash type covers. A signature with hash type `NONE` covers no
outputs, and `SINGLE` covers only the output at the input's own index, so unless the OP_RETURN sits there, a transaction
can keep such a signature valid while its OP_RETURN says anything. Measured on 2026-12-03: the same proof transaction
signed with `NONE` (`0x42`, `0x62`, `0xc2`) and with `SINGLE` (`0x43`) passes `createVirtualMachineBCH(true).verify`,
and the `NONE` one passed `checkTxProof` before this change.

The chain quorum limits what this allows: the transaction has to be one the chain servers hold. Someone would need a
`NONE` or `SINGLE` signature from the address for a coin that is still unspent, and could then send a transaction
carrying their own npub's text. That is unusual (wallets sign `SIGHASH_ALL`), but the proof would then show a link the
key holder never agreed to.

## Decision

The input that proves control of the address must sign every output: its hash type's base type is `SIGHASH_ALL`
(`signsEveryOutput` in `src/core/sighash.ts`). `ANYONECANPAY` and `UTXOS` are allowed, since they only change which
inputs are signed. `SINGLE` is refused even when the OP_RETURN is at the input's index: wallets sign `SIGHASH_ALL`, and
one rule is easier to check by hand than a rule about output positions. Any other input fails `address_match` with
`tx_no_input_from_address`, the same code and text as an input that does not spend from the address, because without a
signature over the OP_RETURN it proves nothing.

## Consequences

- Proofs from wallets that sign `SIGHASH_ALL`, which includes the real proofs in `tests/fixtures/` and the WizardConnect
  option on Link, pass as before.
- `tests/tx-proof-interop.test.ts` signs the same proof with `NONE` and `SINGLE` (and with the `ANYONECANPAY` and
  `UTXOS` flags) and checks that the virtual machine accepts all of them while `checkTxProof` only accepts `SIGHASH_ALL`
  types.
- The same rule applies to anchor commitments and revocations (`commitmentFromTransaction` in `src/core/anchor.ts`; SPEC
  "Valid when", item 2), since their OP_RETURN payload is what the chain is trusted to say: a `NONE` signature from the
  address could otherwise be reused for a revocation or a conflicting commitment, which Pay then refuses (added the same
  day after a second review; `tests/anchor.test.ts` checks both payload types).
- The NIP-39 `bch` draft (`docs/NIP-39-bch.md`) states the rule for other clients.
- Undo: drop the `signsEveryOutput` condition in `checkTxProof` and in `commitmentFromTransaction`.
