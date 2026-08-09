/**
 * Where a published portfolio lives in the Blob store, and what may be written
 * there.
 *
 * One publish is one immutable folder, `portfolio/<publishId>/`, plus a single
 * mutable pointer, `portfolio/current.json`, that decides which folder is live.
 * Nothing is ever written in place, so a half-finished upload can never be the
 * portfolio a visitor sees.
 *
 * This module is pure and has no Blob SDK, DOM, or Node dependency: the browser
 * uses it to name what it is about to upload, the upload-token endpoint uses it
 * to decide whether that name is allowed, and both answers come from the same
 * code (spec section 13).
 */

/** Everything this project writes lives under here. */
export const PORTFOLIO_ROOT = "portfolio/";

/** The one object that decides which publish is live. */
export const CURRENT_POINTER_PATHNAME = `${PORTFOLIO_ROOT}current.json`;

export const MANIFEST_FILENAME = "manifest.json";
export const SOURCE_PDF_FILENAME = "source.pdf";

/**
 * Upper bound on leaves in one book, which also fixes the leaf filename at
 * three digits so `leaf-007.webp` has exactly one spelling. The supplied
 * document makes 52; a 500-page PDF would still fit inside this.
 */
export const MAX_LEAF_COUNT = 1000;

/** `<yyyymmddhhmmss>-<8 lowercase hex>`, e.g. `20260809153045-9f3ac10b`. */
export const PUBLISH_ID_PATTERN = /^\d{14}-[0-9a-f]{8}$/;

export type UploadKind = "leaf" | "manifest" | "source";

export function isPublishId(value: unknown): value is string {
  return typeof value === "string" && PUBLISH_ID_PATTERN.test(value);
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Build a publish id from an instant and a random suffix.
 *
 * Split from {@link createPublishId} so the format is testable without
 * stubbing the clock or the random source. The leading timestamp sorts
 * lexicographically, which is what makes an abandoned folder recognisable
 * later; the suffix is what stops two publishes in the same second colliding.
 */
export function formatPublishId(now: Date, randomSuffix: string): string {
  if (!/^[0-9a-f]{8}$/.test(randomSuffix)) {
    throw new Error("A publish id suffix must be 8 lowercase hex characters.");
  }
  const stamp =
    `${now.getUTCFullYear()}` +
    `${twoDigits(now.getUTCMonth() + 1)}` +
    `${twoDigits(now.getUTCDate())}` +
    `${twoDigits(now.getUTCHours())}` +
    `${twoDigits(now.getUTCMinutes())}` +
    `${twoDigits(now.getUTCSeconds())}`;
  return `${stamp}-${randomSuffix}`;
}

/**
 * A fresh publish id.
 *
 * Only ever called on the server. A client that could choose this could choose
 * to write over the live book, so the id is issued and then handed back to the
 * browser inside a signed ticket rather than taken from a request.
 */
export function createPublishId(now: Date = new Date()): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const suffix = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return formatPublishId(now, suffix);
}

/** The folder one publish owns, with its trailing slash. */
export function publishPrefix(publishId: string): string {
  if (!isPublishId(publishId)) {
    throw new Error("Refusing to build a prefix from an invalid publish id.");
  }
  return `${PORTFOLIO_ROOT}${publishId}/`;
}

/** Canonical filename for a leaf. The only spelling the allowlist accepts. */
export function leafFilename(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_LEAF_COUNT) {
    throw new Error(`Leaf index ${index} is outside the supported range.`);
  }
  return `leaf-${String(index).padStart(3, "0")}.webp`;
}

export function leafPathname(publishId: string, index: number): string {
  return `${publishPrefix(publishId)}${leafFilename(index)}`;
}

export function manifestPathname(publishId: string): string {
  return `${publishPrefix(publishId)}${MANIFEST_FILENAME}`;
}

export function sourcePdfPathname(publishId: string): string {
  return `${publishPrefix(publishId)}${SOURCE_PDF_FILENAME}`;
}

/**
 * Decide what a requested upload path is, or refuse it.
 *
 * This is an allowlist, not a filter: the pathname has to be one of exactly
 * three shapes inside one publish's folder, and anything else is refused
 * without interpretation. The explicit rejections below are redundant against
 * the anchored comparisons that follow them, and are kept because they name
 * the attacks: a later edit that loosens the shape still has to get past them.
 *
 * @returns what the client is allowed to write, or null to refuse.
 */
export function classifyUploadPathname(
  pathname: unknown,
  publishId: string,
): UploadKind | null {
  if (typeof pathname !== "string" || !isPublishId(publishId)) return null;

  // Bounded before anything else so a pathological string cannot be scanned.
  if (pathname.length === 0 || pathname.length > 256) return null;
  // Traversal, absolute paths, Windows separators, and percent-encoding, which
  // would otherwise let `%2e%2e%2f` mean `../` to something further down.
  if (pathname.includes("..")) return null;
  if (pathname.startsWith("/") || pathname.includes("\\")) return null;
  if (pathname.includes("%")) return null;
  // Control characters and whitespace, which some path handlers trim.
  if (/[\p{C}\s]/u.test(pathname)) return null;

  const prefix = publishPrefix(publishId);
  if (!pathname.startsWith(prefix)) return null;

  const filename = pathname.slice(prefix.length);
  if (filename === MANIFEST_FILENAME) return "manifest";
  if (filename === SOURCE_PDF_FILENAME) return "source";

  const leaf = /^leaf-(\d{3})\.webp$/.exec(filename);
  if (leaf) {
    const index = Number(leaf[1]);
    // Round-trip through the canonical name so `leaf-07.webp` and any other
    // spelling of the same index are refused rather than silently accepted.
    if (index < MAX_LEAF_COUNT && leafFilename(index) === filename) {
      return "leaf";
    }
  }

  return null;
}

/**
 * True when a public Blob URL addresses an object inside `prefix`.
 *
 * Used to check URLs that came back from the store before they are written
 * into the pointer, so a URL that resolves somewhere else, or over plain HTTP,
 * cannot be published as the live portfolio.
 */
export function blobUrlIsUnder(url: unknown, prefix: string): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;

  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }
  if (pathname.includes("..")) return false;

  return pathname.replace(/^\/+/, "").startsWith(prefix);
}

/**
 * Strip a user-supplied filename down to something safe to store and display.
 *
 * The name is shown in the admin panel and written into the pointer; it never
 * decides a path, but it is still the one piece of the publish that came from
 * outside, so it loses any directory component and any character that is not
 * plainly a filename.
 */
export function sanitizeSourceName(name: unknown): string {
  if (typeof name !== "string") return "portfolio.pdf";
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\p{C}]/gu, "")
    .replace(/[^\p{L}\p{N}._ -]/gu, "-")
    .replace(/^[.\s-]+/, "")
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : "portfolio.pdf";
}
