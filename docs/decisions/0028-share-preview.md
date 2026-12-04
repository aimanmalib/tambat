# 0028: Link preview image and brand icons

Status: accepted.

## Context

A link to the site shared in a chat app or on social media showed no picture, title or summary: the page had no Open
Graph or Twitter card tags. The browser tab showed a plain green square drawn inline in `index.html`, not the Tambat
mark. The page body is not part of this change; only the document head and new files in `web/public/` are.

## Decision

- Text lives in the lang files: a new `meta` block (`title`, `ogTitle`, `description`, `imageAlt`) in `lang/en.json` and
  `lang/ms.json`. The English title and description are the ones the page already had; `ogTitle` joins `app.name` and
  `app.headline`. Tags use `site.defaultLanguage`: the site is one URL with the language chosen in the browser, so there
  is no page per language to describe.
- Sizes, paths and the card type live in a new top-level `share` section of `config/tambat.json`. The site URL stays in
  `site.publicUrl`. The core library never reads `share`, so the library tarball test lists it as app-only.
- `tools/share/make-images.ts` (`npm run share:images`) draws the files with the Playwright Chromium the project already
  uses for end-to-end tests and the deck: `og.png` from `tools/share/card.html` (the site tokens, the mark and the
  default language's `app.headline`), and every icon scaled from `brand/logo-512.png`, the one source of the mark. It
  stops when text runs off the card or contrast against the paper is below 4.5:1. The home-screen icon is filled edge
  to edge because phones round it themselves. `favicon.ico` is a PNG-in-ICO container written in `tools/share/images.ts`
  (a 6-byte header and a 16-byte entry per image), so no image library is added.
- `tools/share/share-meta.ts` writes the head of `index.html` at build time (a Vite `transformIndexHtml` plugin, no
  package): the title, description, canonical link, the PNG and ICO icons, the home-screen icon, and the Open Graph and
  card tags with an absolute `og:image` from `site.publicUrl`. `index.html` keeps none of these itself, and the plugin
  refuses a page that does, so there is one source. Values are HTML-escaped; a missing `share` value or `meta` key stops
  the build. Only the app page gets the tags: the badge page other sites frame (`web/embed.html`) is never shared alone.
  No inline style or script is added, so the page policy is unchanged.
- The drawn files are committed, so building the site needs no browser. `tools/share/images.sha256` records the hash of
  their inputs and `tests/share-images.test.ts` fails when the files are stale or their sizes differ from `share`.

## Consequences

- Changing the headline, the logo, the tokens or the card template means running `npm run share:images` and committing
  the result; the test says so.
- Changing `config/` or `lang/` changes the one-file verifier's bytes, so its hash in the README changes in the same
  commit, as for any config or text change.
- Adding a language means a `meta` block in its lang file and an `og` locale in `share.ogLocales`; the build says so.
- Rollback: `git revert` the commits (new commits, no history rewrite) and redeploy; the files in `web/public/` go with them.
