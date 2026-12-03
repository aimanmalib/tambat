/**
 * Draw the link-preview image and the brand icons into web/public with Playwright's Chromium, then write the inputs'
 * hash to tools/share/images.sha256 so tests/share-images.test.ts can tell when they are stale.
 * Run after changing the headline, the logo, the tokens or the template: npm run share:images
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { cardHtml, icoFromPngs, ICO_SIZES, inputsHash, publicFile, ROOT, settings, STAMP } from './images.js';

const s = settings();
const { share } = s;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: share.imageWidth, height: share.imageHeight }, deviceScaleFactor: 1 });
  await page.setContent(cardHtml(s), { waitUntil: 'load' });
  // tsx keeps function names with a __name() helper the page does not have; give it one.
  await page.evaluate('window.__name = (f) => f');
  await page.evaluate(() => document.fonts.ready);

  // Text cut off or pushed off the card is a broken preview: stop rather than write it.
  const report = await page.evaluate(() => {
    const card = document.querySelector('.card')!.getBoundingClientRect();
    const clipped = [...document.querySelectorAll('.brand, h1, p')].flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > card.bottom || r.right > card.right || el.scrollWidth > el.clientWidth ? [el.tagName] : [];
    });
    const rgb = (c: string) => (c.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    const lum = (c: string) => {
      const [r = 0, g = 0, b = 0] = rgb(c).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const bg = getComputedStyle(document.body).backgroundColor;
    const contrast = Object.fromEntries(
      ['.brand span', 'h1', 'p'].map((sel) => [sel, Number(ratio(getComputedStyle(document.querySelector(sel)!).color, bg).toFixed(2))]),
    );
    return { clipped, contrast, lines: Math.round(document.querySelector('h1')!.clientHeight / parseFloat(getComputedStyle(document.querySelector('h1')!).lineHeight)) };
  });
  if (report.clipped.length) throw new Error(`text runs off the card: ${report.clipped.join(', ')}`);
  const low = Object.entries(report.contrast).filter(([, r]) => r < 4.5);
  if (low.length) throw new Error(`contrast below 4.5:1: ${JSON.stringify(low)}`);

  const card = await page.screenshot({ type: 'png' });
  if (card.length > share.imageMaxKb * 1024) throw new Error(`${share.image} is ${Math.ceil(card.length / 1024)} KB, over share.imageMaxKb`);

  // Icons: brand/logo-512.png scaled down. The home-screen icon is filled edge to edge, since phones round it themselves.
  const icons = await page.evaluate(
    async ({ sizes, touch }) => {
      const img = document.querySelector<HTMLImageElement>('.brand img')!;
      await img.decode();
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
      const draw = (size: number, fill: boolean) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        if (fill) {
          ctx.fillStyle = accent;
          ctx.fillRect(0, 0, size, size);
        }
        ctx.drawImage(img, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1]!;
      };
      return { small: sizes.map((n) => draw(n, false)), touch: draw(touch, true) };
    },
    { sizes: [...ICO_SIZES, share.faviconSize], touch: share.appleTouchIconSize },
  );
  const small = icons.small.map((b64) => Buffer.from(b64, 'base64'));
  const files: [string, Buffer][] = [
    [share.image, card],
    [share.favicon, small[small.length - 1]!],
    [share.faviconIco, icoFromPngs(small)],
    [share.appleTouchIcon, Buffer.from(icons.touch, 'base64')],
  ];
  for (const [path, bytes] of files) {
    writeFileSync(publicFile(path), bytes);
    console.log(`web/public${path}: ${bytes.length} bytes`);
  }
  writeFileSync(resolve(ROOT, STAMP), `${inputsHash()}\n`);
  console.log(`headline lines: ${report.lines}; contrast against the paper: ${JSON.stringify(report.contrast)}`);
} finally {
  await browser.close();
}
