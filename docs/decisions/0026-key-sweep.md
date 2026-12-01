# 0026: Sweeping a demo key

Status: accepted.

## Context

The project's demo keys (the ones used to show recovery and anchoring on mainnet) still hold a small amount of BCH
after the demo. Moving that amount out needs a command that signs with a key held in a local file. The repository
already has the pieces: `signP2pkh` (`src/core/anchor-sign.ts`), the chain reader with a `send` method
(`src/core/anchor-chain.ts`), and key derivation from a BIP39 phrase (`src/core/paytaca.ts`). What it lacked is a
command that spends every coin to another address, safe to call from an unattended job.

Two facts shaped the design:

- The Electrum reader in `src/core/anchor-chain.ts` drops the server's `token_data` field, so a coin that carries a
  CashToken looks like plain BCH in the listing. A P2PKH sweep with one plain output would burn such a token.
- Node's `JSON.parse` error message quotes the input text. Printing a library error for a broken key file can print
  the phrase.

## Decision

- Pure logic in `src/node/sweep.ts` (coin check, size, fee, refusals, signing; no files, no network). Command line in
  `scripts/sweep-key.ts` with `main(argv, deps)`: the chain opener, the key file reader and the output streams are
  passed in, so tests run against a fake chain (`tests/sweep-key.test.ts`) and never touch a real server.
- Arguments: `--key <file> --to <cashaddr> --from <cashaddr> [--dry-run]`. `--cuba` is accepted as an alias of
  `--dry-run` for an existing caller. Any other argument, a missing one or a repeated one prints the usage, exit 2.
- Order of checks, all before any chain call: `--from` is a P2PKH CashAddr on `config.network`; `--to` is a CashAddr
  on the same network (P2PKH or P2SH, token-aware or not) and not the source; the key file holds a phrase; the key at
  m/44'/145'/0'/0/0 controls `--from`. Any failure is a refusal, exit 3, and the chain is not opened. A key that
  controls another address is refused with that address named: it is public, and it tells an operator holding several
  demo key files which one belongs to `--from` (a dry run against the live demo address found exactly this mix-up).
- Coins: every listed coin is checked against its source transaction (`blockchain.transaction.get`, decoded with
  libauth): the output must exist, pay the source address and hold the listed value, or the command fails. Coins whose
  output carries a token are left alone and reported on stderr (and in the dry run). Unconfirmed coins are spent too:
  this is a sweep of the whole balance, not a commitment that needs a dated block.
- One transaction: every plain coin in, one output to `--to` of total minus fee. No new configuration: fee is
  `anchor.feePerByte` times the exact signed size, the fee may not pass `anchor.maxFeeSats`, and the output may not be
  below `anchor.dustSats`; either case is a refusal. The signed size is checked against the computed size.
- Sending: the txid is computed locally; stdout is exactly `<txid>\n` only when the server reports the same txid.
  A different txid, a send error or a missing `send` exits 1 with nothing on stdout.
- Errors are fixed messages (`key file is not valid JSON`, `no chain server answered`, ...). Library and server
  messages are never printed; anything unexpected prints `unexpected error`. Exit codes: 0 done, 1 chain or send
  failure, 2 usage, 3 refused.

## One-file build

The command is called by unattended jobs that may run on a machine where `node_modules` was removed to save disk,
and a job with a time limit should not depend on `npm ci`. So the command is also built into one file,
`dist-sweep/sweep-key.min.mjs` (Vite SSR build, `vite.sweep.config.ts`: every package bundled, Node built-ins external,
minified, one chunk), plus a two-line entry point `dist-sweep/sweep-key.mjs` that imports it and calls its `run`;
both are written by `npm run build:sweep` and tracked. It is minified on purpose: unminified it is about 13,000 lines,
and a tracked file that size reads as hand-written code to line-count checks; minified output with a `.min.` name is
the usual form for a tracked build. Minifying also drops the module path comments, so the bytes do not depend on
where the packages are installed. The configuration it reads is inlined at build time.
`tests/sweep-build.test.ts` checks that two builds give the same bytes, that the tracked files equal a fresh build,
and that they run alone from an empty folder (usage, then a refusal before any chain call). The optional native
helpers of the WebSocket package are not bundled; it falls back to its JavaScript code. Usage: `docs/SWEEP.md`.

## Tests

`tests/sweep-key.test.ts` generates a fresh phrase, writes a temporary key file and runs the command against
`tests/fake-fulcrum.ts`. Every signed input is checked with libauth's BCH virtual machine. Every line printed by any
test is checked for the phrase, the WIF and the private key hex. Three deliberate breaks were each caught by the tests
before the change was kept: removing the address check, spending token coins, and printing the JSON parser's error.

## Known limits

- `scripts/anchor-demo.ts` spends every listed coin of its address, token or not. It is not changed here; its address
  never received tokens.
- Only the first receiving key of the phrase is swept. Coins on other addresses of the same wallet are not looked for.

## Rollback

The command is new and nothing else calls it. Removing `scripts/sweep-key.ts`, `src/node/sweep.ts`, `scripts/build-sweep.ts`, `vite.sweep.config.ts`, the tests
and `dist-sweep/` restores the previous state.
