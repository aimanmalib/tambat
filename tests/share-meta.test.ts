/**
 * The link-preview head tags (tools/share/share-meta.ts): every value comes from config/tambat.json (share, site) and the
 * default language's meta block, the app page gets them and the framed badge page does not.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../config/tambat.json' with { type: 'json' };
import en from '../lang/en.json' with { type: 'json' };
import ms from '../lang/ms.json' with { type: 'json' };
import { applyShareTags, renderTag, shareMetaPlugin, shareTags, type ShareInput } from '../tools/share/share-meta.js';

const ROOT = resolve(import.meta.dirname, '..');
const input = (): ShareInput => structuredClone({ share: config.share, site: config.site, messages: { en, ms } }) as ShareInput;
const html = () => shareTags(input()).map(renderTag).join('\n');
const attr = (out: string, key: string, name: string) =>
  [...out.matchAll(new RegExp(`<meta ${key}="${name}" content="([^"]*)"`, 'g'))].map((m) => m[1]);
const meta = en.meta;

const transform = (source: string, file: string): string => {
  const hook = shareMetaPlugin(input()).transformIndexHtml as { handler: (h: string, ctx: { filename: string }) => string };
  return hook.handler(source, { filename: resolve(ROOT, file) });
};

describe('link preview tags', () => {
  it('fills every Open Graph and card tag from config and the default language', () => {
    const out = html();
    const base = config.site.publicUrl;
    expect(attr(out, 'property', 'og:title')).toEqual([meta.ogTitle]);
    expect(attr(out, 'property', 'og:description')).toEqual([meta.description]);
    expect(attr(out, 'property', 'og:url')).toEqual([`${base}/`]);
    expect(attr(out, 'property', 'og:site_name')).toEqual([config.share.siteName]);
    expect(attr(out, 'property', 'og:image')).toEqual([`${base}${config.share.image}`]);
    expect(attr(out, 'property', 'og:image')[0]).toMatch(/^https:\/\//);
    expect(attr(out, 'property', 'og:image:width')).toEqual([String(config.share.imageWidth)]);
    expect(attr(out, 'property', 'og:image:height')).toEqual([String(config.share.imageHeight)]);
    expect(attr(out, 'property', 'og:image:alt')).toEqual([meta.imageAlt]);
    expect(attr(out, 'property', 'og:locale')).toEqual([config.share.ogLocales.en]);
    expect(attr(out, 'property', 'og:locale:alternate')).toEqual([config.share.ogLocales.ms]);
    expect(attr(out, 'name', 'twitter:card')).toEqual([config.share.twitterCard]);
    expect(attr(out, 'name', 'twitter:image')).toEqual([`${base}${config.share.image}`]);
    expect(attr(out, 'name', 'description')).toEqual([meta.description]);
    expect(out).toContain(`<title>${meta.title}</title>`);
    expect(out).toContain(`<link rel="canonical" href="${base}/" />`);
    expect(out).toContain(`href="${config.share.favicon}"`);
    expect(out).toContain(`href="${config.share.faviconIco}"`);
    expect(out).toContain(`rel="apple-touch-icon" sizes="${config.share.appleTouchIconSize}x${config.share.appleTouchIconSize}"`);
    expect(out).not.toContain('data:');
  });

  it('follows the site address in config', () => {
    const changed = input();
    changed.site.publicUrl = 'https://example.org';
    const out = shareTags(changed).map(renderTag).join('\n');
    expect(attr(out, 'property', 'og:image')).toEqual([`https://example.org${config.share.image}`]);
  });

  it('escapes text', () => {
    const changed = input();
    changed.messages.en!.meta.ogTitle = 'A & B <c> "d"';
    expect(shareTags(changed).map(renderTag).join('\n')).toContain('content="A &amp; B &lt;c&gt; &quot;d&quot;"');
  });

  it('stops the build when a value is missing', () => {
    const noShare = input() as Partial<ShareInput>;
    delete noShare.share;
    expect(() => shareTags(noShare as ShareInput)).toThrow(/share/);
    const noAlt = input();
    delete (noAlt.messages.en!.meta as Partial<typeof meta>).imageAlt;
    expect(() => shareTags(noAlt)).toThrow(/meta\.imageAlt/);
    const noLocale = input();
    delete (noLocale.share.ogLocales as Partial<Record<string, string>>).ms;
    expect(() => shareTags(noLocale)).toThrow(/ogLocales/);
  });

  it('every language file carries the meta block', () => {
    for (const lang of config.site.languages) {
      const changed = input();
      changed.site.defaultLanguage = lang;
      expect(() => shareTags(changed)).not.toThrow();
    }
  });
});

describe('the pages', () => {
  const index = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const embed = readFileSync(resolve(ROOT, 'web/embed.html'), 'utf8');

  it('index.html carries no title, description, preview tag or inline icon of its own', () => {
    expect(index).not.toMatch(/<title|name="description"|og:|twitter:|rel="icon"|data:/);
  });

  it('the app page gets one title and the preview tags before </head>', () => {
    const out = transform(index, 'index.html');
    expect(out.match(/<title>/g)).toHaveLength(1);
    expect(out).toContain(`<title>${meta.title}</title>`);
    expect(out.match(/property="og:/g)!.length).toBeGreaterThanOrEqual(10);
    expect(out.indexOf('og:image')).toBeLessThan(out.indexOf('</head>'));
    expect(out).toContain('<div id="root"></div>');
  });

  it('the framed badge page is left as it is', () => {
    expect(transform(embed, 'web/embed.html')).toBe(embed);
  });

  it('a page that sets its own title is refused', () => {
    expect(() => applyShareTags('<head><title>x</title></head>', shareTags(input()))).toThrow(/title/);
  });
});
