# Phase 1 findings

Proof of concept against the real `Lin_Portfolio.pdf`, run 2026-08-09.

Spec section 15 sets the exit criterion: *the actual document can be navigated
correctly without eager rendering or page-order defects.* That is met. The open
question the phase existed to answer, whether to render PDF.js in the browser or
pre-render page images, is answered below.

## What was verified

| Claim | Method | Result |
| --- | --- | --- |
| 26 source pages produce 51 content leaves | Unit test + live counter | "1 of 51" in the running app |
| Cover displays alone | Live geometry | Leaf 0 alone on the right half, like a closed book |
| Spreads split into correctly ordered halves | Pixel comparison against poppler | Within 0.5%, see below |
| Lazy rendering | Canvas count after load | 5 canvases for a 52-leaf book |
| Spread cache | Render timing per leaf | Second half of a spread renders in 0 ms |
| Navigation | 10 consecutive flips | Counter advanced 2 per flip, 4 through 22 of 51 |
| Mobile single-page mode | 393x852 viewport | Exactly 1 leaf shown |
| Position stable across layout change | Resize desktop to mobile | Held at "16 of 51" |
| Touch targets | Measured | 45x44 px, meets the 44x44 minimum |
| No clipping at laptop height | Measured | Book bottom sits inside the stage |
| Browser-only code excluded from server bundle | Grep of `.next/server` | No executable server JS references PDF.js or page-flip |

### Page-order verification against an independent renderer

Comparing what the browser actually drew against a poppler render of source
page 2, split at exactly 50%:

| Half | poppler (ground truth) | browser | Difference |
| --- | --- | --- | --- |
| Left | 252.9, 252.9, 252.9 | 252.6, 252.6, 252.6 | 0.3 |
| Right | 195.0, 201.8, 189.6 | 196.3, 203.1, 190.7 | ~1.3 |

Under 0.5% apart, and decisively not swapped: a swap would have put ~196 on the
left. The large discontinuity at the seam is real content, a white left page
meeting a photograph at the centrefold, not a mapping error.

## Two bugs the proof of concept caught

Both were invisible to type checking, linting, and unit tests, and only appeared
when the thing actually ran.

**1. JPEG 2000 images were silently not decoding.** 77 console warnings of
`JpxError: OpenJPEG failed to initialize` across pages 6, 7, 9, 11, and 12.
PDF.js v6 decodes JPX through a WebAssembly OpenJPEG build that must be located
via `wasmUrl`. Pages were rendering with holes and the only signal was a console
warning. Fixed by vendoring `pdfjs-dist/wasm` (plus cmaps, iccs, standard fonts)
into `public/` and configuring the URLs. Now zero warnings.

**2. The book overflowed its container and swallowed the controls.** page-flip
derives its height from whatever width it is handed, so it grew to 870 px inside
a 604 px stage and its hit area covered the buttons underneath. Fixed by sizing
the frame from the available height, since for a book `cols` leaves wide,
height = (width / cols) x leaf ratio, so capping width caps height.

## The rendering measurement

Headless Chrome, Apple Silicon, 1728x1080 at devicePixelRatio 2, which puts the
spread render at ~139 DPI. This is a **best case**: a fast desktop, a fast
browser, and a native-speed machine.

| Measure | Value |
| --- | --- |
| Average leaf render | 282 ms |
| Slowest single leaf | 2,039 ms |
| Slowest observed before the JPX fix | 2,661 ms |

For reference, native poppler on the same machine at 150 DPI takes 0.23 s for
the cover, 0.62 s for a light spread, and 1.53 s for the heaviest page.

A flip needs up to two or three new spread renders because of the read-ahead
buffer, so a turn can queue several seconds of work on a fast desktop. Mid-range
Windows laptops and phones are materially slower than this test machine.

### Pre-rendered images, measured for comparison

Rendering the 51 leaves to WebP at q80, 150 DPI:

| Measure | Value |
| --- | --- |
| Cover | 0.13 MB |
| Spreads | 0.16 to 0.30 MB |
| Whole portfolio | ~5.6 MB, versus 85.4 MB for the PDF |

That is roughly 15x smaller, and each leaf becomes an `<img>` the browser
decodes in milliseconds instead of a canvas rasterisation measured in seconds.
It also removes the Hobby-tier bandwidth exposure, which matters more than it
first appears: exceeding Hobby Blob limits does not bill overage, it **blocks
Blob access for 30 days**, which would take the portfolio offline.

## Recommendation

Switch to publish-time pre-rendering. Convert once per upload, server-side, in
the admin flow that already exists in the plan; keep the PDF as the download
artifact and the source of truth in Blob storage.

Everything built in Phase 1 survives that change. The virtual-page mapping, the
flip adapter, the lazy window, the controls, and the state machine are all
independent of how a leaf's pixels are produced. Only `render-page.ts` is
replaced, and it is already the seam.

The alternative, keeping PDF.js, means accepting multi-second stalls on page
turns for a portfolio whose entire purpose is to feel like a well-made book.
