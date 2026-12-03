/**
 * The link-preview image and the brand icons in web/public: sizes and byte limits come from config.share, the icon file
 * is a PNG-in-ICO container, and the files were drawn from the current inputs (tools/share/images.sha256).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../config/tambat.json' with { type: 'json' };
import { icoEntries, icoFromPngs, ICO_SIZES, inputsHash, pngSize, publicFile, ROOT, STAMP } from '../tools/share/images.js';

const share = config.share;
const file = (sitePath: string) => readFileSync(publicFile(sitePath));

describe('link-preview image', () => {
  it('has the size and byte limit from config.share', () => {
    const bytes = file(share.image);
    expect(pngSize(bytes)).toEqual({ width: share.imageWidth, height: share.imageHeight });
    expect(bytes.length).toBeLessThanOrEqual(share.imageMaxKb * 1024);
  });

  it('was drawn from the current headline, logo, tokens and template', () => {
    expect(readFileSync(resolve(ROOT, STAMP), 'utf8').trim(), 'run npm run share:images').toBe(inputsHash());
  });
});

describe('brand icons', () => {
  it('are square PNGs of the configured sizes', () => {
    expect(pngSize(file(share.favicon))).toEqual({ width: share.faviconSize, height: share.faviconSize });
    expect(pngSize(file(share.appleTouchIcon))).toEqual({ width: share.appleTouchIconSize, height: share.appleTouchIconSize });
  });

  it('include an ICO holding one PNG per size', () => {
    const ico = file(share.faviconIco);
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
    const entries = icoEntries(ico);
    expect(entries.map((e) => e.size)).toEqual([...ICO_SIZES, share.faviconSize]);
    for (const e of entries) expect(pngSize(e.png)).toEqual({ width: e.size, height: e.size });
  });
});

describe('ICO container', () => {
  it('round-trips PNGs and refuses a non-PNG entry', () => {
    const png = file(share.favicon);
    const entries = icoEntries(icoFromPngs([png]));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.png.equals(png)).toBe(true);
    expect(() => icoFromPngs([Buffer.from('not a png')])).toThrow(/PNG/);
  });
});
