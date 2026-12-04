/**
 * Link-preview head tags for the app page (index.html): title, description, Open Graph, the card tags and the icons.
 * Every value comes from config/tambat.json (share, site) and the default language's `meta` block; none lives here.
 * A missing value stops the build rather than shipping an empty tag. The framed badge page (web/embed.html) is left
 * untouched: it is never shared on its own.
 */
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { ICO_SIZES } from './images.js';

export interface Share {
  siteName: string;
  image: string;
  imageWidth: number;
  imageHeight: number;
  twitterCard: string;
  favicon: string;
  faviconSize: number;
  faviconIco: string;
  appleTouchIcon: string;
  appleTouchIconSize: number;
  ogLocales: Record<string, string>;
}
type Meta = { title: string; ogTitle: string; description: string; imageAlt: string };
export interface ShareInput {
  share: Share;
  site: { publicUrl: string; defaultLanguage: string; languages: string[] };
  messages: Record<string, { meta: Meta }>;
}
export interface HeadTag {
  tag: 'title' | 'meta' | 'link';
  attrs: Record<string, string>;
  text?: string;
}

const META_KEYS = ['title', 'ogTitle', 'description', 'imageAlt'] as const;
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const APP_PAGE = resolve(import.meta.dirname, '../../index.html');

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);

const metaText = (messages: ShareInput['messages'], lang: string): Meta => {
  const meta = (messages[lang] as { meta?: Partial<Meta> } | undefined)?.meta ?? {};
  for (const key of META_KEYS) {
    if (typeof meta[key] !== 'string' || meta[key].trim() === '') throw new Error(`share preview: lang/${lang}.json has no meta.${key}`);
  }
  return meta as Meta;
};

const square = (n: number) => `${n}x${n}`;

/** Every head tag of the link preview, in the default language. Pure: config and lang files in, tags out. */
export const shareTags = ({ share, site, messages }: ShareInput): HeadTag[] => {
  if (!share) throw new Error('share preview: config/tambat.json has no share section');
  const base = site?.publicUrl ?? '';
  if (!/^https:\/\/[^/]+$/.test(base)) throw new Error('share preview: site.publicUrl must be an https address without a trailing slash');
  for (const key of ['image', 'favicon', 'faviconIco', 'appleTouchIcon'] as const) {
    if (!share[key]?.startsWith('/')) throw new Error(`share preview: share.${key} must start with /`);
  }
  const lang = site.defaultLanguage;
  const text = metaText(messages, lang);
  const ogLocale = (code: string) => {
    const tag = share.ogLocales?.[code];
    if (!tag) throw new Error(`share preview: share.ogLocales has no entry for ${code}`);
    return tag;
  };
  const ext = share.image.split('.').pop()?.toLowerCase() ?? '';
  const imageType = IMAGE_TYPES[ext];
  if (!imageType) throw new Error(`share preview: share.image must be a PNG or JPEG, not .${ext}`);
  const page = `${base}/`;
  const image = `${base}${share.image}`;
  const prop = (property: string, content: string): HeadTag => ({ tag: 'meta', attrs: { property, content } });
  const name = (n: string, content: string): HeadTag => ({ tag: 'meta', attrs: { name: n, content } });
  const link = (attrs: Record<string, string>): HeadTag => ({ tag: 'link', attrs });
  return [
    { tag: 'title', attrs: {}, text: text.title },
    name('description', text.description),
    link({ rel: 'canonical', href: page }),
    link({ rel: 'icon', type: 'image/png', sizes: square(share.faviconSize), href: share.favicon }),
    link({ rel: 'icon', sizes: [...ICO_SIZES, share.faviconSize].map(square).join(' '), href: share.faviconIco }),
    link({ rel: 'apple-touch-icon', sizes: square(share.appleTouchIconSize), href: share.appleTouchIcon }),
    prop('og:type', 'website'),
    prop('og:site_name', share.siteName),
    prop('og:url', page),
    prop('og:title', text.ogTitle),
    prop('og:description', text.description),
    prop('og:image', image),
    prop('og:image:type', imageType),
    prop('og:image:width', String(share.imageWidth)),
    prop('og:image:height', String(share.imageHeight)),
    prop('og:image:alt', text.imageAlt),
    prop('og:locale', ogLocale(lang)),
    ...site.languages.filter((l) => l !== lang).map((l) => prop('og:locale:alternate', ogLocale(l))),
    name('twitter:card', share.twitterCard),
    name('twitter:title', text.ogTitle),
    name('twitter:description', text.description),
    name('twitter:image', image),
    name('twitter:image:alt', text.imageAlt),
  ];
};

export const renderTag = ({ tag, attrs, text }: HeadTag): string => {
  if (tag === 'title') return `<title>${escapeHtml(text ?? '')}</title>`;
  const attrText = Object.entries(attrs).map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
  return `<${tag}${attrText} />`;
};

/** Puts the tags before </head>. The page must not carry its own title, description or icon: they come from here. */
export const applyShareTags = (html: string, tags: readonly HeadTag[]): string => {
  if (/<title[\s>]|<meta\s+name="description"|<link\s+rel="icon"/i.test(html)) {
    throw new Error('share preview: index.html sets its own title, description or icon; they come from config and the lang files');
  }
  const at = html.search(/<\/head>/i);
  if (at < 0) throw new Error('share preview: index.html has no </head>');
  const block = tags.map((t) => `    ${renderTag(t)}\n`).join('');
  return `${html.slice(0, at).trimEnd()}\n${block}  ${html.slice(at)}`;
};

/** Vite plugin: the same tags in dev and build, on the app page only. Tags are worked out once, when the config loads. */
export const shareMetaPlugin = (input: ShareInput): Plugin => {
  const tags = shareTags(input);
  return {
    name: 'tambat-share-meta',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => (resolve(ctx.filename) === APP_PAGE ? applyShareTags(html, tags) : html),
    },
  };
};
