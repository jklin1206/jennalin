# Decisions

Amendments to `PORTFOLIO_SITE_PLAN.md`. Where this file and the spec disagree,
this file is newer. Each entry records what was decided and why, so the reasoning
survives past the conversation it happened in.

## Product answers (spec section 17)

Confirmed 2026-08-09 by the owner:

- Public display name is **Jenna Lin**. The spec's "Jiyin Lin" and the GitHub
  account `jklin1206` are neither of them the name that goes on the site.
- Header carries her name at the top, with the `Portfolio` label.
- Page turning is conventional left-to-right.
- The PDF download control is visible.
- Admin sign-in email is `linjenna12@gmail.com`.
- No custom domain; the site ships on the default Vercel-hosted domain.
- Requested aesthetic is "modern and classic", consistent with the spec's
  monochrome architectural system.

## Auth: signed cookie via `jose`, not Auth.js

The spec asks for the "current stable Auth.js Credentials provider". There isn't
one: `next-auth@latest` is v4, built for the Pages Router, and v5 has been in
beta for a long time (`5.0.0-beta.32` at time of writing).

For a single hard-coded owner with no adapter, no OAuth, and no user table, a
bcrypt comparison plus a signed HTTP-only cookie satisfies every requirement in
spec section 8 without taking a beta dependency on a moving API.

## Rendering: pre-rendered leaves (settled 2026-08-09)

Phase 1 measured it and the owner approved the switch. The book is rendered
once, ahead of time, into WebP leaves; the viewer consumes a manifest of images
and ships no PDF renderer at all. 85.4 MB became 7.2 MB, and the public client
bundle lost PDF.js entirely.

`scripts/prerender-leaves.ts` does this locally.
Phase 4 moved it into the admin upload, where the owner's browser converts the
PDF at publish time; that keeps it off a Vercel function, which is what the
spec's size limits require anyway.
`lib/pdf/render-page.ts` was retained through Phases 2 and 3 for exactly that
purpose and is now what `lib/pdf/convert-to-leaves.ts` is built on.

The original reasoning follows.

## Rendering: originally deferred to measurement in Phase 1

The spec (section 12) assumes bandwidth and memory are the binding constraints
and defers any conversion pipeline past v1. Measurement says otherwise.

`Lin_Portfolio.pdf` is 85 MB but contains only 20.5 MB of raster imagery across
1,879 objects. The remaining ~76% is vector line-work and fonts from CAD and
Illustrator exports, which makes the viewer **rasterisation-CPU-bound rather
than bandwidth-bound**.

Phase 1 therefore builds the PDF.js viewer first and measures it, rather than
committing to either approach up front. See `docs/phase-1-findings.md`.

## The viewer decides the spread, not page-flip

page-flip chooses between one page and two from width alone
(`blockWidth < minWidth * 2`), which knows nothing about how tall the space is.
On a portrait tablet that kept a two-page spread filling 57% of the height with
the rest empty.

The viewer decides instead, from the geometry: a spread is used only when two
leaves side by side still reach the full height, which is exactly
`availableWidth >= availableHeight * 2 * leafAspect`. Below that a single page
is strictly larger. On a 768x1024 tablet the leaf went from 361px wide to 637px.

page-flip has no orientation setter, so the adapter writes its threshold out of
reach in whichever direction it wants. Two consequences are documented in
`flip-book-adapter.tsx`: the settings object is read live on every layout pass,
which is what makes this work, and page-flip mirrors `minWidth` onto its
container as a CSS floor, which has to be cleared or the book is measured at the
sentinel's size.

## Turn requests are queued, not dropped

page-flip ignores `flipNext` while a turn is running but reports itself readable
again after about 100ms of an 820ms animation. A reader clicking at a natural
pace therefore lost better than half their clicks to a control that looked live:
eight clicks at 300ms apart advanced three spreads.

Requests are now counted and worked off, and a backlog shortens the animation so
the book riffles to catch up. Eight clicks advance eight spreads at any speed.
This is also why the turn controls no longer carry a busy state: the queue makes
one unnecessary, and a disabled button cannot accept the next click.

## Transient unavailability is `aria-disabled`, never `disabled`

Disabling a focused button blurs it and drops focus to the document body, so
every keyboard page turn used to mean tabbing back from the top of the page.
Controls that are only briefly unavailable therefore use `aria-disabled` and
guard in the handler, which says the same thing to assistive technology while
keeping the button focusable.

## page-flip is unmaintained

`page-flip@2.0.7` was last published 2022-05-12, predates React 19, and ships no
TypeScript definitions (`types/page-flip.d.ts` is hand-written here). It is
confined behind `flip-book-adapter.tsx` so it can be replaced by a CSS 3D
implementation without touching anything above that boundary.

## Next.js 16 specifics

- The route-interception file is `proxy.ts`, not `middleware.ts`, and it defaults
  to the Node.js runtime, so `bcryptjs` works there. Next's own documentation
  warns against relying on it alone for authorisation, which matches the spec's
  requirement to re-check inside the upload handler.
- `dynamic(..., { ssr: false })` is only valid inside a Client Component, so the
  viewer is loaded through a `"use client"` wrapper and the home page stays a
  Server Component.
- TypeScript is pinned to 5.x. TypeScript 7 (the Go-native compiler) is released
  but should not be adopted mid-project.

## PDF.js runtime assets are required, not optional

This document embeds JPEG 2000 images. PDF.js v6 decodes them through a
WebAssembly OpenJPEG build that must be pointed at with `wasmUrl`. Without it,
decoding fails **silently** apart from a console warning, and affected pages
render incomplete. `cMapUrl`, `iccUrl`, and `standardFontDataUrl` are configured
for the same reason.

## Reduced motion cannot mean zero

`page-flip` throws `Invalid flipping time` for a flipping time of zero, and the
throw happens in the constructor. Honouring `prefers-reduced-motion` by asking
for no animation therefore meant the book never appeared at all: the viewer sat
on "Opening" for good. It now asks for one millisecond, the shortest page-flip
accepts, which lands on the next frame.

The adapter's failures are also caught now and shown as the error notice with
the PDF download, rather than leaving the reader on a page that never arrives.

## Local `.env` files silently truncate bcrypt hashes

A bcrypt hash begins `$2b$12$`. dotenv expands an unescaped `$` as a variable
reference, so `ADMIN_PASSWORD_HASH` loaded as a 41-character fragment of the
60-character hash and every sign-in failed with a correct password and no useful
error. Quoting does not prevent it; escaping each `$` as `\$` does.

Vercel environment variables are not processed by dotenv, so the hash is pasted
there unescaped. Documented in `.env.example` and the README because it costs an
hour to rediscover.

## A publish session is a signed ticket, not a request parameter

The upload-token endpoint has to answer "which folder may this browser write
into?" fifty-odd times per publish, and there is no database to remember the
answer between requests.

Letting the browser send the publish id would mean a client could name the
folder that is currently live and overwrite the book in place.
So the server mints the id once, in `/api/portfolio/publish/start`, and returns
a short-lived JWT over it.
Every later request carries that ticket, and both the token endpoint and the
promotion endpoint derive the id from the signature rather than from the
payload.

The ticket is signed with `AUTH_SECRET` but under a different issuer and
audience from the session cookie, so neither can be presented as the other.
Verified: replaying a session cookie as a ticket is refused.

## Blob paths are an allowlist, not a filter

`classifyUploadPathname` accepts exactly three shapes inside one publish's
folder and refuses everything else without interpreting it, including a leaf
name spelled any way but the canonical `leaf-000.webp`.
Refusal is the default, so a future filename that nobody anticipated is rejected
rather than allowed.

Cleanup works the same way round: candidate folders come from listing
`portfolio/` folded, each candidate has to parse back into the exact publish-id
format, and only objects listed under that folder are deleted.
`current.json` lives outside every publish folder and so can never be a
candidate.

## The pointer is read from origin storage, not the CDN

Blob refuses a `cacheControlMaxAge` below one minute, and `current.json` is the
one object here that is overwritten in place.
A cached read could therefore serve the previous book for up to a minute after a
publish, which is exactly the moment the owner is watching.
`get(..., { useCache: false })` reads from origin storage instead; everything
else keeps the default month, because every other object has a URL unique to its
publish.

## The home page renders per request

Spec section 7 asks that a `list()` not run for every visitor and that the cache
be invalidated only after a successful publish. The page satisfies the first by
reading one small pointer object and never listing, and `revalidatePath("/")`
still runs at the end of promotion.

It was first written as a cached page with `revalidate = 3600`, relying on that
invalidation to make a new book appear. Testing the flow against a real store
showed the page never regenerated under `next start`, by path or by time, so a
publish did not change the site at all. That is a host behaviour rather than a
bug in this code, and it may well work on Vercel, but "replace the live
portfolio without a redeploy" is the product's central promise and cannot rest
on a caching guarantee this repository cannot verify.

`export const dynamic = "force-dynamic"` makes it unconditional. The cost is one
pointer read per render, a small JSON object next to a book of images. Verified
by breaking `current.json` in the live store and watching the page fall back to
`/public` with no rebuild, then recover when it was restored.

One consequence worth knowing: Blob writes take a few seconds to become visible
even to an origin read, so the first visitor immediately after a publish can
still be served the previous book. It corrects itself on the next request.

## The upload panel is loaded the way the viewer is

The conversion code is behind two boundaries.
`dynamic(..., { ssr: false })` keeps it out of the server build, and a second
`import()` inside the publish handler keeps it out of the admin page's first
chunk.

The first boundary is not cosmetic: with the panel imported normally, Turbopack
emitted a 524 KB SSR chunk containing PDF.js for a route that can never run it.
Verified after the change by walking the chunk graph reachable from `/`: PDF.js
and the Blob SDK appear in neither it nor `.next/server`.

## PDF.js assets are vendored at build time, not committed

The in-browser conversion needs the worker, the OpenJPEG WebAssembly build,
cmaps, iccs, and standard fonts to be served from `/public`, and those are
git-ignored.
`prebuild` runs `sync:pdfjs-assets`, so Vercel produces them during the build
rather than the repository carrying five megabytes of vendored binaries that
would then need to be kept in step with `pdfjs-dist`.

## The admin entrance is a gesture, not a link

Spec section 4 asks for no prominent public admin navigation. Three taps on the
wordmark within 700ms opens sign-in, with a faint rule growing under the name so
the gesture acknowledges itself. `/admin` still resolves if typed, so this is a
shortcut rather than the only way in, and the heading is not exposed as an
interactive control to assistive technology.
