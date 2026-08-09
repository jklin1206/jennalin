# jennalin

Architecture portfolio site for Jenna Lin. The public page is a digital book the
visitor turns by click, swipe, or keyboard; an owner-only admin area replaces the
live portfolio without a redeploy.

The specification is `PORTFOLIO_SITE_PLAN.md` (kept outside this repo). Approved
departures from it are in `docs/decisions.md`, and the measurements behind the
rendering approach are in `docs/phase-1-findings.md`.

**Status:** public viewer, owner sign-in, and the upload-and-publish workflow
are built.
Without a Blob store the site falls back to a book generated locally and served
from `/public`, which is how local development works.

## Local setup

```bash
npm install
cp .env.example .env.local        # then fill it in, see the note below
cp /path/to/Lin_Portfolio.pdf public/portfolio.pdf
npm run prerender                 # PDF -> 51 leaf images + manifest
npm run dev
```

The source PDF and the generated leaves are git-ignored. The PDF is 81 MB and
Vercel's Hobby plan caps a deployment's source files at 100 MB; in production
both the images and the PDF come from Vercel Blob.

> **Filling in `.env.local`:** a bcrypt hash starts with `$2b$12$`, and dotenv
> expands an unescaped `$` as a variable reference, which silently truncates the
> hash so every sign-in fails with no useful error. Escape each `$` as `\$` in
> the local file. Quoting does not help. Vercel environment variables are not
> run through dotenv, so paste the hash there unescaped.

## The book is pre-rendered, not rendered live

Roughly three quarters of the source PDF is vector line-work from CAD and
Illustrator exports. Rasterising that in the browser measured up to two seconds
per leaf on a fast desktop, so the book is rendered once, ahead of time, into
WebP leaves:

| | PDF in the browser | Pre-rendered leaves |
| --- | --- | --- |
| Transferred | 85.4 MB | 7.2 MB |
| Per leaf | up to ~2,000 ms | an image decode |
| Public JS | PDF.js + 1.2 MB worker + 3.9 MB wasm | none |

`npm run prerender` does this locally.
In production the owner's browser does it, once, at publish time.
Both go through the same `buildVirtualPages`, so the two cannot produce
different books.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Unit tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run prerender` | Regenerate `public/leaves` from `public/portfolio.pdf` |
| `npm run sync:pdfjs-assets` | Vendor PDF.js assets into `/public`; runs automatically before `build` |

## Layout

```
app/
  page.tsx                public book; stays a Server Component
  admin/                  sign-in and the owner area
  api/session/route.ts    sign in and out
  api/portfolio/
    publish/start/        issues the signed publish ticket
    upload/               Blob upload tokens, narrowed per object
    publish/              promotes a finished upload, then cleans up
proxy.ts                  redirects signed-out visitors away from /admin
components/
  site-header.tsx         wordmark; three taps opens sign-in
  portfolio-viewer/
    index.tsx             client-only loader (dynamic import, ssr: false)
    portfolio-viewer.tsx  viewer state, leaf window, fitting
    flip-book-adapter.tsx the only file that knows page-flip exists
    viewer-controls.tsx   drawn icons, counter, download
  admin/upload-panel/     client-only; convert, upload, publish, with progress
lib/
  auth.ts                 bcrypt + signed cookie, server only
  portfolio.ts            the only module that talks to the Blob store
  blob/paths.ts           publish ids, prefixes, the upload allowlist
  blob/publication.ts     the pointer, the local fallback, manifest checking
  blob/publish-ticket.ts  signed publish session, server only
  blob/publish-client.ts  browser: convert, upload, promote
  blob/source-file.ts     what a picked file has to be, before anything loads
  leaves/manifest.ts      the published book as a list of images, plus the
                          leaf window and the reader's position
  leaves/build-manifest.ts  assembles that list once the images have URLs
  pdf/virtual-pages.ts    pure source-page to book-leaf mapping
  pdf/render-page.ts      browser PDF.js: opening a document and drawing leaves
  pdf/convert-to-leaves.ts  the pre-render script, moved into the browser
scripts/prerender-leaves.ts
types/page-flip.d.ts      hand-written; page-flip ships none
```

## How the page mapping works

The source PDF mixes page sizes: a 612x792 portrait cover followed by 25
landscape 1224x792 spreads. The book needs uniform leaves, so every landscape
page is split down the middle and portrait pages pass through whole. The
supplied document yields **51 content leaves**, plus one synthetic back cover so
the book ends on a single leaf the way it begins.

`lib/pdf/virtual-pages.ts` is pure and has no PDF.js or DOM dependency, so the
mapping is unit tested directly. The pre-render script and the viewer share it,
which is why the split cannot drift between them.

A closing leaf is appended only when the content count is odd. Showing the first
and last leaves alone and pairing the rest needs an even total, so an even count
already ends correctly and padding it would create the hanging page the padding
exists to prevent.

## How the book fits the screen

Two leaves face the reader only when a spread still reaches the full height of
the space; below that a single page is strictly larger, so a portrait tablet
turns one page at a time rather than showing a small spread in a tall empty
frame. The viewer makes that call from the measured geometry and the flip engine
follows. `docs/decisions.md` has the reasoning and what it costs.

## Signing in

There is one account, configured by environment variable. Three taps on the name
in the header opens sign-in; `/admin` also works if typed directly. Sessions are
a bcrypt comparison plus a signed, HTTP-only cookie. `proxy.ts` redirects
signed-out visitors, but it is only a convenience: every protected page and route
verifies the signature itself, so a forged cookie gets past the redirect and no
further.

## Replacing the portfolio

The owner picks a PDF in `/admin` and their browser does the work: it converts
the document to WebP leaves, uploads them straight to Vercel Blob, and asks the
server to make them live.
Nothing large passes through a Vercel Function.

```
portfolio/<publishId>/manifest.json
portfolio/<publishId>/leaf-000.webp ...
portfolio/<publishId>/source.pdf
portfolio/current.json          <- the pointer that decides what is live
```

Each publish writes a new folder and nothing else.
`current.json` is written last, only after every object is in the store and the
manifest has been checked against what the store actually holds, so a publish
that stops half way leaves the live portfolio exactly as it was.
Once the pointer moves, every other publish folder is deleted and
`revalidatePath("/")` re-renders the home page.

**`publishId` is issued by the server and never taken from a request.**
The browser gets it back inside a short-lived signed ticket, and the
upload-token endpoint re-derives it from that ticket on every one of the
fifty-odd requests a publish makes.
Each token it issues is narrowed to one exact pathname, one content type, and
one size ceiling, with overwriting disabled, so a token can neither name another
publish's folder nor replace anything already there.

Without `BLOB_READ_WRITE_TOKEN` the admin panel says so and the site reads
`/public` instead, which is what makes `npm run prerender` enough for local
development.
