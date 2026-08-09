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

`scripts/prerender-leaves.ts` does this locally today. Phase 4 moves it into the
admin upload, where the owner's browser converts the PDF at publish time. That
keeps it off a Vercel function, which is what the spec's size limits require
anyway. `lib/pdf/render-page.ts` is retained unused for exactly that purpose.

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

## Local `.env` files silently truncate bcrypt hashes

A bcrypt hash begins `$2b$12$`. dotenv expands an unescaped `$` as a variable
reference, so `ADMIN_PASSWORD_HASH` loaded as a 41-character fragment of the
60-character hash and every sign-in failed with a correct password and no useful
error. Quoting does not prevent it; escaping each `$` as `\$` does.

Vercel environment variables are not processed by dotenv, so the hash is pasted
there unescaped. Documented in `.env.example` and the README because it costs an
hour to rediscover.

## The admin entrance is a gesture, not a link

Spec section 4 asks for no prominent public admin navigation. Three taps on the
wordmark within 700ms opens sign-in, with a faint rule growing under the name so
the gesture acknowledges itself. `/admin` still resolves if typed, so this is a
shortcut rather than the only way in, and the heading is not exposed as an
interactive control to assistive technology.
