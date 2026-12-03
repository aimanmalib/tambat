/**
 * Inputs and file formats for the link-preview image and the brand icons (drawn by tools/share/make-images.ts). Text,
 * sizes and paths come from config/tambat.json (share, site) and the default language's lang file; colours and fonts
 * from web/tokens.css; the mark from brand/logo-512.png, the one source of every icon.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
export const STAMP = 'tools/share/images.sha256';
export const LOGO = 'brand/logo-512.png';
const TEMPLATE = 'tools/share/card.html';
const TOKENS = 'web/tokens.css';
/** Extra sizes in favicon.ico besides share.faviconSize: 32 px is the classic tab and bookmark size. */
export const ICO_SIZES = [32] as const;

const read = (p: string) => readFileSync(resolve(ROOT, p));
const json = (p: string) => JSON.parse(read(p).toString('utf8')) as Record<string, unknown>;

type Share = { siteName: string; image: string; imageWidth: number; imageHeight: number; imageMaxKb: number; favicon: string; faviconSize: number;
  faviconIco: string; appleTouchIcon: string; appleTouchIconSize: number };
type Settings = { share: Share; publicUrl: string; headline: string };

/** What the files depend on. A missing value stops the build rather than drawing an empty card. */
export const settings = (): Settings => {
  const c = json('config/tambat.json') as { share?: Share; site?: { publicUrl?: string; defaultLanguage?: string } };
  if (!c.share) throw new Error('config/tambat.json has no share section');
  const lang = c.site?.defaultLanguage;
  const headline = (json(`lang/${lang}.json`).app as { headline?: string } | undefined)?.headline;
  if (!c.site?.publicUrl || !headline) throw new Error(`site.publicUrl or app.headline (lang/${lang}.json) is missing`);
  return { share: c.share, publicUrl: c.site.publicUrl, headline };
};

/** web/public file served at a site path such as /og.png. */
export const publicFile = (sitePath: string) => resolve(ROOT, 'web/public', sitePath.replace(/^\//, ''));

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);

/** The preview card as one self-contained HTML page (tokens and the mark inlined). */
export const cardHtml = (s: Settings = settings()): string => {
  const values: Record<string, string> = {
    tokens: read(TOKENS).toString('utf8'),
    width: String(s.share.imageWidth),
    height: String(s.share.imageHeight),
    name: esc(s.share.siteName),
    logo: `data:image/png;base64,${read(LOGO).toString('base64')}`,
    headline: esc(s.headline),
    host: esc(new URL(s.publicUrl).host),
  };
  return read(TEMPLATE)
    .toString('utf8')
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
      const v = values[k];
      if (v === undefined) throw new Error(`${TEMPLATE}: unknown placeholder {{${k}}}`);
      return v;
    });
};

/** Hash of everything the drawn files depend on; tests compare it with STAMP. */
export const inputsHash = (): string => {
  const s = settings();
  const h = createHash('sha256');
  for (const p of [TEMPLATE, TOKENS, LOGO, 'tools/share/images.ts', 'tools/share/make-images.ts']) h.update(read(p));
  h.update(JSON.stringify([s.share, s.publicUrl, s.headline]));
  return h.digest('hex');
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = (b: Buffer) => b.subarray(0, 8).equals(PNG_SIGNATURE);

/** Width and height from a PNG's IHDR chunk. */
export const pngSize = (b: Buffer): { width: number; height: number } => {
  if (!isPng(b)) throw new Error('not a PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
};

/** An ICO file whose images are PNGs (6-byte header, one 16-byte directory entry per image, then the PNG bytes). */
export const icoFromPngs = (pngs: Buffer[]): Buffer => {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = pngs.map((png) => {
    if (!isPng(png)) throw new Error('ICO entries must be PNG');
    const { width, height } = pngSize(png);
    const e = Buffer.alloc(16);
    e.writeUInt8(width >= 256 ? 0 : width, 0);
    e.writeUInt8(height >= 256 ? 0 : height, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    return e;
  });
  return Buffer.concat([header, ...dir, ...pngs]);
};

/** The images in an ICO file, read back from its directory. */
export const icoEntries = (ico: Buffer): { size: number; png: Buffer }[] =>
  Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i;
    const start = ico.readUInt32LE(at + 12);
    return { size: ico.readUInt8(at) || 256, png: ico.subarray(start, start + ico.readUInt32LE(at + 8)) };
  });
