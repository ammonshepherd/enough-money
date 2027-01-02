# Landing page

Everything in this folder is copied as it is to the root of the site
(`https://enoughmoney.app/`) when the app is built. The app itself is built
into `dist/app/` and served at `https://enoughmoney.app/app/` (decided in
v0.43.0). This README is not copied.

## Rules for the landing page

- **Plain static files.** No build step: what is here is what is served.
  Vite does not process these files, so reference assets with absolute
  paths (`/landing.css`, `/images/hero.webp`).
- **Content Security Policy.** The whole site gets the app's policy from
  `_headers` (written by `vite.config.ts`): scripts, styles, fonts and images
  only from this site (images also as `data:`), no inline `<script>`, no
  `<style>` blocks and no `style="…"` attributes, no third-party fonts,
  analytics or embeds. Self-host fonts and images in this folder. A new
  outside resource needs a change to `contentSecurityPolicy` in
  `vite.config.ts`, which also applies to the app, so ask first.
- **Keep `legacy-redirect.js` as the first script in `<head>`** of
  `index.html`. It sends old links (`/#budget`) and home screen icons saved
  before v0.43.0 on to `/app/`.
- **Keep `sw.js`.** It retires the old app's service worker at the root.
  Do not add a service worker or a web app manifest to the landing page; the
  installable app is `/app/` only.
- `getting-started.html` is the full how-to guide (v0.76.0), the one place
  that explains the whole app: change it whenever what it describes
  changes. Its "Set up your budget" topics say the same as the app's
  Manage → Getting Started (`src/views/GettingStartedHelp.tsx`, setup
  steps only, linking here); change both together. Each topic is an
  `<article>` with an id, listed in the same order under Contents
  (`e2e/landing.spec.ts` checks this). Never name the theme colour
  (purple) in its text, since people can choose their own.
- **Do not create an `app/` folder here**; that path belongs to the app.
- The app's icons are at `/app/icons/` and can be used here. Link to the
  app as `/app/`.
- Colours: purple `#4b2a68` (theme), background `#faf8fc`; the logo is
  `/app/icons/icon.svg`.

## Pictures

`images/` holds phone screenshots of the app with the test database's
sample household. Retake them all when a pictured screen changes:
`npm run landing:screenshots` (needs `.env.test` and `cwebp`, from
`brew install webp`). It reseeds the test project, photographs the app
(`landing-screenshots/shots.spec.ts`, saving nothing) and writes
600px-wide WebP files here. A new picture: add a `shot(…)` to that spec.

`getting-started.html` shows pictures from two places, both taken on the
memory store by `npm run help:screenshots` (needs `cwebp`, no
`.env.test`). Retake them when a pictured screen changes.

- `/app/help/` (`public/help/`), which the app shows too: a brand-new
  budget going through setup (`help-screenshots/shots.spec.ts`).
- `images/guide/`: the sample budget (`src/models/sampleData.ts`) on a
  fixed day (`help-screenshots/guide.spec.ts`).

`email/` holds pictures for the emails Supabase sends
(`supabase/templates/`), as JPEG or PNG because email clients do not show
WebP. `email/envelopes.jpg` is `images/envelopes.webp` cut to its envelope
rows (600 × 836); cut it again when that picture is retaken.

## Videos

Tutorial videos are planned in `videos/` at the repository root, with
their transcripts and captions (`videos/README.md`). A video served from
the site itself goes in `videos/` here (`https://enoughmoney.app/videos/`):
the `.mp4`, a poster `.jpg` and its `captions.vtt` as a `<track>`. Each file
must be under Cloudflare's 25 MiB limit. A YouTube embed instead needs
`frame-src` added to the policy (see the Content Security Policy rule
above).

## Sections and the old-link redirect

`legacy-redirect.js` forwards any `#…` address to the app, except the
landing page's own sections listed in it (`#why`, `#how-it-works`,
`#faq`). A new in-page link needs its id added there;
`e2e/landing.spec.ts` checks this.

## Previewing

`npm run build`, then `npx wrangler@4.177.0 dev` serves `dist/` the way
Cloudflare will (with `_headers`) at <http://localhost:8787/>. `npm run dev`
serves only the app, at <http://localhost:5173/app/>.
