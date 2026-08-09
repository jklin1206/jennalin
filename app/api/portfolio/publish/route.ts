import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentOwner } from "@/lib/auth";
import {
  MANIFEST_FILENAME,
  SOURCE_PDF_FILENAME,
  manifestPathname,
  publishPrefix,
  sanitizeSourceName,
  sourcePdfPathname,
} from "@/lib/blob/paths";
import { readPublishTicket } from "@/lib/blob/publish-ticket";
import { checkPublishedManifest } from "@/lib/blob/publication";
import type { PortfolioPointer } from "@/lib/blob/publication";
import {
  fetchUploadedJson,
  isBlobConfigured,
  listPublishObjects,
  sweepPublishesExcept,
  writePortfolioPointer,
} from "@/lib/portfolio";

export const runtime = "nodejs";

/**
 * Make an uploaded publish the live portfolio.
 *
 * Promotion is the only moment the public book changes, and it happens after
 * every object is already in the store: the pointer is written last, from
 * URLs the store itself reported, against a manifest that has been checked
 * leaf by leaf. A publish that fails anywhere before that leaves the current
 * portfolio exactly as it was (spec section 7).
 */

/** Refusals the owner sees. None of them describe the store or the request. */
const MESSAGES = {
  expiredSession: "Your session has expired. Sign in again.",
  unavailable: "Publishing is not available on this deployment.",
  expiredUpload: "This upload has expired. Start it again.",
  incomplete: "The upload is incomplete. Try publishing again.",
  unreadable: "The converted book could not be verified. Try again.",
  failed: "The portfolio could not be published. Try again.",
} as const;

function refuse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  if (!(await currentOwner())) return refuse(MESSAGES.expiredSession, 401);
  if (!isBlobConfigured()) return refuse(MESSAGES.unavailable, 503);

  let payload: { ticket?: unknown; sourceName?: unknown };
  try {
    payload = await request.json();
  } catch {
    return refuse(MESSAGES.failed, 400);
  }

  const publishId = await readPublishTicket(payload.ticket);
  if (!publishId) return refuse(MESSAGES.expiredUpload, 401);

  const prefix = publishPrefix(publishId);
  const sourceName = sanitizeSourceName(payload.sourceName);

  try {
    // The store is the authority on what was uploaded. Nothing in the request
    // names a URL, so nothing in the request can aim the pointer elsewhere.
    const objects = await listPublishObjects(publishId);
    const byPathname = new Map(
      objects
        .filter((object) => object.pathname.startsWith(prefix))
        .map((object) => [object.pathname, object]),
    );

    const manifestObject = byPathname.get(manifestPathname(publishId));
    const pdfObject = byPathname.get(sourcePdfPathname(publishId));
    if (!manifestObject || !pdfObject || pdfObject.size === 0) {
      console.warn(
        `[publish] ${publishId} missing ${!manifestObject ? MANIFEST_FILENAME : SOURCE_PDF_FILENAME}`,
      );
      return refuse(MESSAGES.incomplete, 409);
    }

    const storedUrls = new Set([...byPathname.values()].map((o) => o.url));
    const manifest = await fetchUploadedJson(manifestObject.url);
    const check = checkPublishedManifest(manifest, storedUrls, publishId);
    if (!check.ok) {
      console.warn(`[publish] ${publishId} rejected: ${check.reason}`);
      return refuse(MESSAGES.unreadable, 409);
    }

    const pointer: PortfolioPointer = {
      publishId,
      manifestUrl: manifestObject.url,
      pdfUrl: pdfObject.url,
      publishedAt: new Date().toISOString(),
      sourceName,
      leafCount: check.leafCount,
    };
    await writePortfolioPointer(pointer);

    // The home page renders per request, so it already reads this pointer on
    // the next visit. This clears any cached shell above it, and keeps the new
    // book appearing immediately if the page is ever made cacheable again.
    revalidatePath("/");

    // Cleanup is deliberately after the pointer and outside the success
    // condition: the new portfolio is already live, and leftover objects are a
    // storage bill rather than a broken site (spec section 10).
    const sweep = await sweepPublishesExcept(publishId);

    return NextResponse.json({
      ok: true,
      pointer,
      cleanupIncomplete: sweep.incomplete,
    });
  } catch (error) {
    console.error(
      `[publish] ${publishId} failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return refuse(MESSAGES.failed, 500);
  }
}
