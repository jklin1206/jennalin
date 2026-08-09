import "server-only";

import { del, get, list, put } from "@vercel/blob";
import type { ListBlobResultBlob } from "@vercel/blob";
import {
  CURRENT_POINTER_PATHNAME,
  PORTFOLIO_ROOT,
  isPublishId,
  publishPrefix,
} from "./blob/paths";
import {
  LOCAL_SOURCES,
  parsePortfolioPointer,
  resolvePortfolioSources,
  type PortfolioPointer,
  type PortfolioSources,
} from "./blob/publication";

/**
 * The published portfolio, as the server sees it.
 *
 * Everything that touches the Blob store goes through here, so the pages and
 * route handlers above deal in pointers and URLs rather than in the SDK. Blob
 * is the source of truth; there is no database and nothing caches the answer
 * except the framework's own render cache, which publishing invalidates.
 */

/** Objects deleted per request, so one book never sends an unbounded body. */
const DELETE_BATCH = 50;

/** Blobs are optional: without a token the site runs entirely from /public. */
export function isBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

/**
 * Never let a storage failure take the portfolio down.
 *
 * A visitor who cannot be told which book is live is better served the
 * pre-rendered fallback, or the viewer's empty state, than an error page. The
 * cause is logged for the owner, without the request that carried the token.
 */
function reportStorageFailure(operation: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : "unknown error";
  console.error(`[portfolio] ${operation} failed: ${detail}`);
}

/**
 * Read the pointer that decides which publish is live.
 *
 * `useCache: false` reads from origin storage rather than the CDN. The pointer
 * is the one object here that is overwritten in place, and Blob will not cache
 * anything for less than a minute, so a cached read could serve the previous
 * book for up to a minute after a publish.
 *
 * @returns the live pointer, or null when nothing is published or the store is
 *   unreachable.
 */
export async function readPortfolioPointer(): Promise<PortfolioPointer | null> {
  if (!isBlobConfigured()) return null;

  try {
    const result = await get(CURRENT_POINTER_PATHNAME, {
      access: "public",
      useCache: false,
    });
    if (!result || result.statusCode !== 200) return null;

    const document: unknown = await new Response(result.stream).json();
    const pointer = parsePortfolioPointer(document);
    if (!pointer) {
      reportStorageFailure("pointer read", new Error("unreadable current.json"));
    }
    return pointer;
  } catch (error) {
    reportStorageFailure("pointer read", error);
    return null;
  }
}

/** Where the public viewer should read the book from. */
export async function getPortfolioSources(): Promise<PortfolioSources> {
  if (!isBlobConfigured()) return LOCAL_SOURCES;
  return resolvePortfolioSources(await readPortfolioPointer());
}

/**
 * Every object under one publish's folder.
 *
 * `list` pages at a thousand objects, which one book will never reach, but the
 * loop is here so a future longer document cannot silently list a prefix
 * partially and have the caller treat it as complete.
 */
export async function listPublishObjects(
  publishId: string,
): Promise<ListBlobResultBlob[]> {
  const prefix = publishPrefix(publishId);
  const found: ListBlobResultBlob[] = [];
  let cursor: string | undefined;

  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    found.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  return found;
}

/** Fetch an uploaded manifest so it can be checked before it goes live. */
export async function fetchUploadedJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`manifest fetch returned ${response.status}`);
  }
  return response.json();
}

/**
 * Make a publish live.
 *
 * Written last and in one request, so the pointer only ever names a folder
 * whose contents are already complete. A failure here leaves the previous book
 * published and the new folder as garbage the next publish sweeps up.
 */
export async function writePortfolioPointer(
  pointer: PortfolioPointer,
): Promise<void> {
  await put(CURRENT_POINTER_PATHNAME, JSON.stringify(pointer, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
    // The floor Blob accepts. Reads that must be current pass useCache: false.
    cacheControlMaxAge: 60,
  });
}

export interface SweepResult {
  /** Publish folders removed. */
  removed: number;
  /** True when something could not be deleted and is still taking up space. */
  incomplete: boolean;
}

/**
 * Delete every publish except the live one.
 *
 * The product keeps no version history (spec section 7), so once a new book is
 * live every other publish folder is either the portfolio it replaced or an
 * upload that was abandoned part way. Both are garbage.
 *
 * Deletion is scoped by construction: candidates come from listing
 * `portfolio/` folded, each candidate has to parse as a publish id, and only
 * objects listed under that exact folder are passed to `del`. `current.json`
 * sits outside every publish folder and so can never be a candidate, which is
 * checked rather than assumed.
 */
export async function sweepPublishesExcept(
  livePublishId: string,
): Promise<SweepResult> {
  if (!isPublishId(livePublishId)) {
    throw new Error("Refusing to sweep without a valid live publish id.");
  }
  const livePrefix = publishPrefix(livePublishId);

  const stale: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: PORTFOLIO_ROOT, mode: "folded", cursor });
    for (const folder of page.folders) {
      if (folder === livePrefix) continue;
      const id = folder.slice(PORTFOLIO_ROOT.length).replace(/\/$/, "");
      // A folder only qualifies if its name round-trips through the publish-id
      // format, which is what keeps the sweep off anything else in the store.
      if (isPublishId(id) && publishPrefix(id) === folder) stale.push(id);
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  let removed = 0;
  let incomplete = false;

  for (const publishId of stale) {
    const prefix = publishPrefix(publishId);
    try {
      const objects = await listPublishObjects(publishId);
      const urls = objects
        .filter((object) => object.pathname.startsWith(prefix))
        .map((object) => object.url);
      for (let at = 0; at < urls.length; at += DELETE_BATCH) {
        await del(urls.slice(at, at + DELETE_BATCH));
      }
      removed += 1;
    } catch (error) {
      reportStorageFailure(`cleanup of ${prefix}`, error);
      incomplete = true;
    }
  }

  return { removed, incomplete };
}
