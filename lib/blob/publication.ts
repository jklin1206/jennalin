/**
 * What "published" means, as data.
 *
 * The Blob store holds one pointer object, `portfolio/current.json`, and this
 * module is the only place that decides whether a candidate pointer is real,
 * what the public page should read when there is not one, and whether a
 * finished upload is coherent enough to become the live book.
 *
 * Pure, so all of it is unit tested. Anything that talks to the store lives in
 * `lib/portfolio.ts`.
 */

import type { LeafManifest, LeafManifestEntry } from "@/lib/leaves/manifest";
import {
  MAX_LEAF_COUNT,
  blobUrlIsUnder,
  isPublishId,
  publishPrefix,
} from "./paths";

/** The pointer document. Everything a visitor needs, and nothing more. */
export interface PortfolioPointer {
  publishId: string;
  manifestUrl: string;
  pdfUrl: string;
  /** ISO 8601. */
  publishedAt: string;
  /** The owner's filename, sanitised, kept only to show in the admin panel. */
  sourceName: string;
  /** Leaves backed by real pages, excluding any synthetic closing leaf. */
  leafCount: number;
}

export type PortfolioOrigin = "blob" | "local";

export interface PortfolioSources {
  manifestUrl: string;
  pdfUrl: string;
  origin: PortfolioOrigin;
}

/**
 * What `npm run prerender` writes into `/public`.
 *
 * Keeping this as the fallback is what lets the site run with no Blob store at
 * all, which is how local development works and how the first deploy behaves
 * before anything has been published.
 */
export const LOCAL_SOURCES: PortfolioSources = {
  manifestUrl: "/leaves/manifest.json",
  pdfUrl: "/portfolio.pdf",
  origin: "local",
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Read a pointer document, or reject it.
 *
 * The pointer is written by this application, but it is fetched over the public
 * internet from a public bucket, so it is treated as untrusted input: both URLs
 * have to resolve inside the folder the publish id names, which means a pointer
 * cannot aim the viewer at anything this project did not upload.
 *
 * @returns the pointer, or null if it is missing a field or internally
 *   inconsistent.
 */
export function parsePortfolioPointer(value: unknown): PortfolioPointer | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Record<string, unknown>;

  const { publishId, manifestUrl, pdfUrl, publishedAt, sourceName, leafCount } =
    candidate;

  if (!isPublishId(publishId)) return null;

  const prefix = publishPrefix(publishId);
  if (!blobUrlIsUnder(manifestUrl, prefix)) return null;
  if (!blobUrlIsUnder(pdfUrl, prefix)) return null;

  if (!isNonEmptyString(publishedAt) || Number.isNaN(Date.parse(publishedAt))) {
    return null;
  }
  if (!isNonEmptyString(sourceName)) return null;
  if (
    typeof leafCount !== "number" ||
    !Number.isInteger(leafCount) ||
    leafCount <= 0 ||
    leafCount > MAX_LEAF_COUNT
  ) {
    return null;
  }

  return {
    publishId,
    manifestUrl,
    pdfUrl,
    publishedAt,
    sourceName,
    leafCount,
  };
}

/**
 * Where the viewer should read the book from.
 *
 * A missing or unreadable pointer is not an error: it falls back to the
 * pre-rendered copy in `/public`, and when that is absent too the viewer
 * already draws its empty state from the 404.
 */
export function resolvePortfolioSources(
  pointer: PortfolioPointer | null,
): PortfolioSources {
  if (!pointer) return LOCAL_SOURCES;
  return {
    manifestUrl: pointer.manifestUrl,
    pdfUrl: pointer.pdfUrl,
    origin: "blob",
  };
}

export type PublishRejection =
  | "malformed-manifest"
  | "empty-manifest"
  | "too-many-leaves"
  | "leaf-outside-publish"
  | "leaf-missing-from-store"
  | "unsafe-placeholder"
  | "count-mismatch";

export type PublishCheck =
  | { ok: true; leafCount: number }
  | { ok: false; reason: PublishRejection };

function isLeafEntry(value: unknown): value is LeafManifestEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.index === "number" &&
    (entry.file === null || typeof entry.file === "string") &&
    (entry.placeholder === null || typeof entry.placeholder === "string") &&
    typeof entry.isCover === "boolean" &&
    typeof entry.isBackCover === "boolean"
  );
}

function isLeafManifest(value: unknown): value is LeafManifest {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    Array.isArray(candidate.leaves) &&
    candidate.leaves.every(isLeafEntry) &&
    typeof candidate.contentLeafCount === "number" &&
    typeof candidate.generatedFromPageCount === "number" &&
    typeof candidate.leafPixelWidth === "number" &&
    typeof candidate.leafWidthPt === "number" &&
    typeof candidate.leafHeightPt === "number" &&
    candidate.leafWidthPt > 0 &&
    candidate.leafHeightPt > 0
  );
}

/**
 * Decide whether an uploaded manifest may become the live book.
 *
 * `storedUrls` is the set of URLs the store itself reported under this
 * publish's folder, so this compares the manifest against what actually
 * exists rather than against what the browser claims it uploaded. Every image
 * the viewer will request therefore has to be an object this publish owns.
 *
 * @param manifest parsed contents of the uploaded `manifest.json`
 * @param storedUrls URLs listed under `portfolio/<publishId>/`
 * @param publishId the publish being promoted
 */
export function checkPublishedManifest(
  manifest: unknown,
  storedUrls: ReadonlySet<string>,
  publishId: string,
): PublishCheck {
  if (!isLeafManifest(manifest)) {
    return { ok: false, reason: "malformed-manifest" };
  }
  if (manifest.leaves.length === 0) {
    return { ok: false, reason: "empty-manifest" };
  }
  if (manifest.leaves.length > MAX_LEAF_COUNT) {
    return { ok: false, reason: "too-many-leaves" };
  }

  const prefix = publishPrefix(publishId);
  let contentLeaves = 0;

  for (const leaf of manifest.leaves) {
    const inlinePlaceholder =
      leaf.placeholder === null || leaf.placeholder.startsWith("data:image/");
    if (!inlinePlaceholder) {
      // A placeholder is inlined straight into the page as an image source, so
      // it must be self-contained data rather than a URL that could be pointed
      // anywhere.
      return { ok: false, reason: "unsafe-placeholder" };
    }

    if (leaf.file === null) continue;
    contentLeaves += 1;

    if (!blobUrlIsUnder(leaf.file, prefix)) {
      return { ok: false, reason: "leaf-outside-publish" };
    }
    if (!storedUrls.has(leaf.file)) {
      return { ok: false, reason: "leaf-missing-from-store" };
    }
  }

  if (contentLeaves === 0) return { ok: false, reason: "empty-manifest" };
  if (manifest.contentLeafCount !== contentLeaves) {
    return { ok: false, reason: "count-mismatch" };
  }

  return { ok: true, leafCount: contentLeaves };
}
