# jennalin

Architecture portfolio site for Jenna Lin. The public page is a digital book the
visitor turns by click, swipe, or keyboard; an owner-only admin area replaces the
live PDF without a redeploy.

The specification is `PORTFOLIO_SITE_PLAN.md` (kept outside this repo). Approved
departures from it are recorded in `docs/decisions.md`.

**Status: Phase 1, proof of concept.** The viewer reads a PDF from `/public` and
the admin area does not exist yet.

## Local setup

```bash
npm install
npm run sync:pdfjs-assets   # vendor the PDF.js worker + wasm into public/
cp /path/to/Lin_Portfolio.pdf public/portfolio.pdf
npm run dev
```

The PDF and the vendored PDF.js assets are deliberately git-ignored: the source
document is 81 MB, and Vercel's Hobby plan caps a deployment's source files at
100 MB. In production the PDF is served from Vercel Blob instead.

`npm run sync:pdfjs-assets` is required, not optional. This document embeds
JPEG 2000 imagery, which PDF.js decodes through a WebAssembly build of OpenJPEG.
Without the vendored `wasm/` directory those images fail to decode and pages
render with holes in them, warning only to the console.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Unit tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run sync:pdfjs-assets` | Re-copy PDF.js runtime assets after upgrading `pdfjs-dist` |

## Layout

```
app/                      routes; the home page stays a Server Component
components/
  portfolio-viewer/
    index.tsx             client-only loader (dynamic import, ssr: false)
    portfolio-viewer.tsx  viewer state, lazy render window, controls
    flip-book-adapter.tsx the only file that knows page-flip exists
lib/pdf/
  virtual-pages.ts        pure source-page to book-leaf mapping
  render-page.ts          PDF.js loading, rendering, LRU cache
types/page-flip.d.ts      hand-written types; page-flip ships none
```

## How the page mapping works

The source PDF mixes page sizes: a 612x792 portrait cover followed by 25
landscape 1224x792 spreads. The viewer needs uniform leaves, so every landscape
page is split down the middle into a left and a right leaf and portrait pages
pass through whole. The supplied document yields **51 content leaves**, plus one
synthetic back cover so the book can end on a single leaf the way it begins.

Both halves of a spread come from one render, cached by source page, so turning
from a left leaf to its right leaf costs no rendering work.

`lib/pdf/virtual-pages.ts` is pure and has no PDF.js or DOM dependency, so the
mapping is unit tested directly.
