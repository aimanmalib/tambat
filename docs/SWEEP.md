# Sweeping a demo key

`dist-sweep/sweep-key.mjs` moves every plain BCH coin of one address to another address in a single P2PKH
transaction. It exists to empty the demo keys after a demo. It is a two-line entry point; the code is
`dist-sweep/sweep-key.min.mjs`, a one-file build of `scripts/sweep-key.ts` with every package inside. Both files are
tracked, so the command runs with Node 22 and nothing else: no `node_modules`, no `npm ci`.

Decision records: [0026](decisions/0026-key-sweep.md), [0029](decisions/0029-live-switch.md) (live switch).

## Command

Working directory (`cwd`): the repository root. The configuration is built into the file, so the working directory
only matters for a relative `--key` path. Call it as an argument list, no shell needed:

```
<node 22> dist-sweep/sweep-key.mjs --key <file> --to <cashaddr> --from <cashaddr> [--dry-run]
```

| Argument | Meaning |
|----------|---------|
| `--key <file>` | JSON file `{ "phrase": "..." }`: a BIP39 phrase. The key used is the first receiving key, m/44'/145'/0'/0/0, as a phrase wallet derives it. Keep it mode 0600 and out of git. |
| `--from <cashaddr>` | The address being swept. It must be the P2PKH address of that key on the configured network, or the command refuses before reading the chain. |
| `--to <cashaddr>` | The recipient: a CashAddr on the same network (P2PKH or P2SH, token-aware or not), not the source. |
| `--dry-run` | Print the plan as JSON and send nothing. `--cuba` is accepted as an alias. |

Each argument appears once; anything else prints the usage.

## Live switch

Two environment variables are checked after the arguments and before the key file is read:

| Variable | Effect |
|----------|--------|
| `TAMBAT_SAPU_KERING` | Set to anything but empty: the command refuses in every mode, the dry run included. The test configuration sets it, so no test run can read a key or send. |
| `TAMBAT_SAPU_HIDUP` | A live run (no `--dry-run` / `--cuba`) needs it set to exactly `1`. A dry run does not need it. |

A refusal by either switch is exit 3 with one fixed line on stderr naming the variable, and nothing on stdout; the key
file is not opened and the chain is not contacted. A scheduled caller that sends must pass `TAMBAT_SAPU_HIDUP=1` in the
environment of that one command:

```
TAMBAT_SAPU_HIDUP=1 <node 22> dist-sweep/sweep-key.mjs --key <file> --to <cashaddr> --from <cashaddr>
```

Older scripts or harnesses that run the live command without the switch are now refused before the key is read. Run
them again with `--dry-run` (or `--cuba`) to see the plan; a dry run behaves exactly as before.

Values come from `config/tambat.json`, read at build time: `network`, `anchor.electrum` (chain servers),
`anchor.feePerByte`, `anchor.maxFeeSats` and `anchor.dustSats`. After changing them, rebuild the file
(`npm run build:sweep`).

## What it does

1. Checks `--from`, `--to` and the key file, and that the key controls `--from`. Nothing touches the network before
   this passes.
2. Lists the coins of `--from` and reads each coin's source transaction. A coin whose source output does not pay the
   address with the listed value stops the command. A coin that carries a CashToken is not spent; it is reported on
   stderr and in the dry run.
3. Builds one transaction: every plain coin in, one output to `--to` of total minus fee. Fee is `feePerByte` times the
   exact signed size. A fee above `maxFeeSats`, or an output below `dustSats`, is a refusal.
4. With `--dry-run`, prints the plan. Otherwise sends it and checks that the server reports the locally computed txid.

## Output and exit codes

| Exit | Meaning | stdout |
|------|---------|--------|
| 0 | Done | Live run: exactly `<txid>\n`. Dry run: JSON with `from`, `to`, `coins`, `tokenCoins`, `totalSats`, `sizeBytes`, `feeSats`, `sendSats`, `txid`, `sent: false`. |
| 1 | Chain or send failure (no server answered, a source transaction does not match, the server refused the transaction or reported another txid) | empty |
| 2 | Usage | empty |
| 3 | Refused: the live switch (see above), bad address, wrong network, recipient is the source, key file unreadable or without a phrase, key does not control `--from` (the message names the address it does control), no plain coins, fee too high, output below dust | empty |

A caller treats the run as sent only when the exit code is 0 and stdout is one 64-character hex txid. Messages go to
stderr, one line each.

## Safety

- The command never prints the phrase, the private key, a WIF or the key file's content. Every error is a fixed
  message; library and server messages are not passed through, so a broken key file cannot echo its text.
- A live run sends one transaction and is not retried. Try `--dry-run` first. It needs `TAMBAT_SAPU_HIDUP=1`.
- Token coins stay where they are. Coins on other addresses of the same wallet are not looked for.

## Build

```
npm run build:sweep
```

Writes `dist-sweep/sweep-key.min.mjs`, its SHA-256 (`dist-sweep/sweep-key.min.mjs.sha256`) and the entry point
`dist-sweep/sweep-key.mjs`. The build is reproducible; `tests/sweep-build.test.ts` rebuilds it twice, checks that the
tracked files are the current build, and runs them alone from an empty folder.
