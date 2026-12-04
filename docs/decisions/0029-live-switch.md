# 0029: Live switch for commands that move funds

Status: accepted.

## Context

Two commands in this repository sign and send BCH transactions with a key read from a local file:
`scripts/sweep-key.ts` (built into `dist-sweep/sweep-key.mjs`, see [0026](0026-key-sweep.md)) and
`scripts/anchor-demo.ts` (see [0008](0008-optional-bch-anchor.md)). Both were live by default: a sweep sends unless
`--dry-run` is given, and the key file was read before any other check. Their tests run against a fake chain through
injected dependencies, but nothing stopped a small edit to a test, a harness or a scheduled job from turning a run into
a real sweep. A single flag on the command line is one mistake away from a mainnet transaction.

## Decision

- One small pure module, `src/node/live-switch.ts`, holds the switch names and one function,
  `switchRefusal(switch, live, env)`. Each command calls it once, right after its arguments are parsed and before its
  key file is read or a chain server is opened.
- Two independent switches per command:
  - a dry switch (`TAMBAT_SAPU_KERING` for the sweep, `TAMBAT_ANCHOR_KERING` for the anchor demo): when set to any
    non-empty value, the command refuses in every mode, the dry run included, and reads no key;
  - a live switch (`TAMBAT_SAPU_HIDUP` for the sweep, `TAMBAT_ANCHOR_HIDUP` for the anchor demo): a run that would send
    needs it set to exactly `1`.
- A refusal is exit 3 (the existing "refused, nothing sent" code) with one fixed line on stderr that names the
  variable, and nothing on stdout.
- The test configuration (`vitest.config.ts`, `test.env`) sets the dry switch. Tests that exercise a live path pass
  their own environment with the live switch to a fake chain; a test that forgets to do so is refused. Breaking only
  one of the two checks is caught by the tests, and the dry switch keeps any test run from reading a real key.
- A dry run without any switch behaves exactly as before.
- Both commands are behind the switch. The anchor demo checks it on the first line of its exported `main`, before the
  key file named by `TAMBAT_DEMO_KEYS` (or the default demo key file) is read; its tests always pass an explicit
  environment whose `TAMBAT_DEMO_KEYS` points at a file that does not exist, so a run that gets past the switch fails on
  the missing file before any relay or chain server is reached.

## Consequences

- Scheduled callers that send must pass `TAMBAT_SAPU_HIDUP=1` in the environment of that command, and
  `anchor-demo.ts --broadcast` needs `TAMBAT_ANCHOR_HIDUP=1`. The anchor demo without `--broadcast` needs no switch.
- Older scripts or harnesses that run the live command without the switch are now refused with exit 3 before the key
  file is read. They can only be run again as a dry run (`--dry-run` or `--cuba` for the sweep, no `--broadcast` for the
  anchor demo), or by deliberately adding the switch.
- The switch names are a contract between the command and its callers, kept in one place; fees, limits and servers
  stay in `config/tambat.json`.
- Undo: revert the commit. The one-file build is tracked, so the same revert restores the previous build.
