import { describe, expect, it } from 'vitest';
import { SWEEP_SWITCH, switchRefusal } from '../src/node/live-switch.js';

const DRY = 'refused: TAMBAT_SAPU_KERING is set, so no key is read and nothing is sent';
const LIVE = 'refused: a live sweep needs TAMBAT_SAPU_HIDUP=1; no key was read (use the dry run to see the plan)';

describe('live switch', () => {
  it('the test run itself has the sweep dry switch set', () => {
    expect(process.env.TAMBAT_SAPU_KERING).toBe('1');
    expect(switchRefusal(SWEEP_SWITCH, false, process.env)).toBe(DRY);
    expect(switchRefusal(SWEEP_SWITCH, true, { ...process.env, TAMBAT_SAPU_HIDUP: '1' })).toBe(DRY);
  });

  const cases: [string, boolean, Record<string, string>, string | null][] = [
    ['dry switch, dry run', false, { TAMBAT_SAPU_KERING: '1' }, DRY],
    ['dry switch, live run', true, { TAMBAT_SAPU_KERING: '1' }, DRY],
    ['dry switch wins over the live switch', true, { TAMBAT_SAPU_KERING: 'yes', TAMBAT_SAPU_HIDUP: '1' }, DRY],
    ['dry switch, dry run, live switch set', false, { TAMBAT_SAPU_KERING: '0', TAMBAT_SAPU_HIDUP: '1' }, DRY],
    ['empty dry switch counts as unset (live run, live switch)', true, { TAMBAT_SAPU_KERING: '', TAMBAT_SAPU_HIDUP: '1' }, null],
    ['empty dry switch counts as unset (dry run)', false, { TAMBAT_SAPU_KERING: '' }, null],
    ['live run, no switch', true, {}, LIVE],
    ['live run, live switch empty', true, { TAMBAT_SAPU_HIDUP: '' }, LIVE],
    ['live run, live switch "true"', true, { TAMBAT_SAPU_HIDUP: 'true' }, LIVE],
    ['live run, live switch "0"', true, { TAMBAT_SAPU_HIDUP: '0' }, LIVE],
    ['live run, live switch " 1"', true, { TAMBAT_SAPU_HIDUP: ' 1' }, LIVE],
    ['live run, live switch 1', true, { TAMBAT_SAPU_HIDUP: '1' }, null],
    ['dry run, no switch', false, {}, null],
    ['dry run, live switch 1', false, { TAMBAT_SAPU_HIDUP: '1' }, null],
  ];
  it.each(cases)('%s', (_name, live, env, expected) => {
    expect(switchRefusal(SWEEP_SWITCH, live, env)).toBe(expected);
  });

  it('switches of another command do not count', () => {
    expect(switchRefusal(SWEEP_SWITCH, true, { TAMBAT_ANCHOR_HIDUP: '1' })).toBe(LIVE);
    expect(switchRefusal(SWEEP_SWITCH, false, { TAMBAT_ANCHOR_KERING: '1' })).toBeNull();
  });
});
