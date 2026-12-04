/**
 * Two environment switches checked before a command that can move funds reads its key (docs/decisions/0029-live-switch.md).
 * `dry`: when set (not empty), the command refuses in every mode, so a test run can never read a key or send.
 * `live`: a live run (one that would send) needs it set to exactly `1`; a dry run does not.
 * Pure: the caller passes the environment and prints the returned refusal, exit 3.
 */
export interface LiveSwitch {
  dry: string;
  live: string;
  action: string;
}

export const SWEEP_SWITCH: LiveSwitch = { dry: 'TAMBAT_SAPU_KERING', live: 'TAMBAT_SAPU_HIDUP', action: 'sweep' };

export const ANCHOR_SWITCH: LiveSwitch = { dry: 'TAMBAT_ANCHOR_KERING', live: 'TAMBAT_ANCHOR_HIDUP', action: 'anchor' };

/** The fixed refusal message, or null when the command may go on to read its key. */
export function switchRefusal(sw: LiveSwitch, live: boolean, env: Readonly<Record<string, string | undefined>>): string | null {
  if (env[sw.dry]) return `refused: ${sw.dry} is set, so no key is read and nothing is sent`;
  if (live && env[sw.live] !== '1') return `refused: a live ${sw.action} needs ${sw.live}=1; no key was read (use the dry run to see the plan)`;
  return null;
}
