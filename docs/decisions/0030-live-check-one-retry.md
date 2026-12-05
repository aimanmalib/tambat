# 0030: One retry for the live browser check

Status: accepted.

## Context

`deploy/deploy.sh` runs `e2e/live.spec.ts` (read-only, Chromium desktop and WebKit iPhone 13) against the public URL
after the route changes, and a failed check rolls back ([0004](0004-deploy-and-headers.md)). On 3 Dec 2026 a deploy of a
correct build failed this check once with Chromium `net::ERR_NETWORK_CHANGED` during a PDF download: the container host
changed a network interface in the middle of the test. Nothing in the build was wrong; the same check passed when run
again. `playwright.config.ts` retries only when `CI` is set, and the deploy script does not set it, so one host network
blip was enough to roll back a good deploy.

## Decision

- `browser_check` runs `npx playwright test --retries=1 --reporter=line`. The flag lives in the deploy script, not in
  the shared config and not in the command that wraps the browser run, so the CI policy in `playwright.config.ts` and
  every e2e assertion stay as they are.
- One retry, not two: the failure seen is a short network event. A test that fails twice still fails the check, and the
  script still rolls back (`exec "$SELF" --rollback`). The call has no `|| true`.
- A test that passes only on its retry is reported as `flaky` in the deploy log, so a blip is visible rather than
  hidden.
- `tests/deploy-script.test.ts` holds the shape: exactly one `--retries=1` on the `playwright test` line, no other
  `--retries=` value, no `|| true` inside `browser_check`, and a failed check still leads to the rollback. Removing the
  flag, changing it to `--retries=2`, or adding `|| true` each turns one case red.

## Evidence

A throwaway spec outside the repository, run with the same flags through Chromium (5 Dec 2026). A test that throws on
its first attempt and passes on the retry:

```
[1/1] [chromium] › flaky.spec.mjs:2:1 › passes on second try
[2/1] (retries) [chromium] › flaky.spec.mjs:2:1 › passes on second try (retry #1)
  1) [chromium] › flaky.spec.mjs:2:1 › passes on second try ──────────
    Error: simulated net::ERR_NETWORK_CHANGED
  1 flaky
rc=0
```

A test whose assertion fails on every attempt:

```
[2/1] (retries) [chromium] › broken.spec.mjs:2:1 › fails every time (retry #1)
    Error: expect(locator).toHaveText(expected) failed
    Retry #1 ──────────
    Error: expect(locator).toHaveText(expected) failed
  1 failed
rc=1
```

The `line` reporter prints the `flaky` summary on its own, so no second reporter is needed. No real deploy was run;
the flag takes effect on the next deploy.

## Not in scope

- The shared `playwright.config.ts` (`retries: CI ? 1 : 0`) and the e2e assertions.
- Other sites with the same live check pattern are recorded, not changed here: two of them have no retry on their live
  check yet, one already uses `--retries=2`, and one already retries once on live runs only.

## Undo

Remove `--retries=1` from `browser_check` and the matching cases in `tests/deploy-script.test.ts`.
