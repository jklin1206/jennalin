/**
 * Virtual-page mapping.
 *
 * The source PDF mixes page sizes: a portrait cover and a run of landscape
 * spreads that are each exactly twice the cover's width. The book viewer needs
 * uniformly sized leaves, so every landscape spread is split down the middle
 * into a left and a right leaf while portrait pages pass through whole.
 *
 * This module is pure and has no PDF.js or DOM dependency so it can be unit
 * tested directly (spec section 14).
 */

/** A page as reported by the PDF, in PDF points. */
export interface SourcePageSize {
  /** 1-based page number, matching PDF.js `getPage(n)`. */
  pageNumber: number;
  widthPt: number;
  heightPt: number;
}

export type LeafSide = "full" | "left" | "right";

export interface VirtualPage {
  /** 0-based position in the book, including any synthetic back cover. */
  index: number;
  /** 1-based source page to render. Null only for a synthetic leaf. */
  sourcePage: number | null;
  side: LeafSide;
  widthPt: number;
  heightPt: number;
  /**
   * Horizontal slice of the rendered source page this leaf occupies, as
   * fractions of the source page width. A whole page is {0, 1}; the left half
   * of a spread is {0, 0.5}; the right half is {0.5, 0.5}.
   */
  clip: { xFraction: number; widthFraction: number };
  isCover: boolean;
  isBackCover: boolean;
}

export interface BuildVirtualPagesOptions {
  /**
   * Append a blank leaf so the book ends on a single back cover. Page-flip
   * engines that show the first page alone also want the last page alone,
   * which requires an even leaf count.
   */
  withBackCover?: boolean;
  /**
   * A page is treated as a two-page spread when width / height meets or
   * exceeds this. The cover here is 612x792 (0.77) and spreads are 1224x792
   * (1.55), so anything landscape is unambiguously a spread.
   */
  spreadAspectThreshold?: number;
}

export const DEFAULT_SPREAD_ASPECT_THRESHOLD = 1.4;

export interface VirtualPageMap {
  pages: VirtualPage[];
  /** Leaves backed by real PDF content, excluding a synthetic back cover. */
  contentLeafCount: number;
  /** Leaf dimensions in PDF points. All leaves share these. */
  leafWidthPt: number;
  leafHeightPt: number;
}

/** True when a page is wide enough to be a two-page spread. */
export function isSpread(
  page: SourcePageSize,
  threshold: number = DEFAULT_SPREAD_ASPECT_THRESHOLD,
): boolean {
  if (page.heightPt <= 0) return false;
  return page.widthPt / page.heightPt >= threshold;
}

/**
 * Expand source pages into ordered book leaves.
 *
 * Ordering follows the physical book: source page 2's left half, then its
 * right half, then source page 3's left half, and so on.
 */
export function buildVirtualPages(
  sourcePages: SourcePageSize[],
  options: BuildVirtualPagesOptions = {},
): VirtualPageMap {
  const {
    withBackCover = true,
    spreadAspectThreshold = DEFAULT_SPREAD_ASPECT_THRESHOLD,
  } = options;

  const pages: VirtualPage[] = [];

  for (const source of sourcePages) {
    if (isSpread(source, spreadAspectThreshold)) {
      const halfWidth = source.widthPt / 2;
      pages.push({
        index: pages.length,
        sourcePage: source.pageNumber,
        side: "left",
        widthPt: halfWidth,
        heightPt: source.heightPt,
        clip: { xFraction: 0, widthFraction: 0.5 },
        isCover: false,
        isBackCover: false,
      });
      pages.push({
        index: pages.length,
        sourcePage: source.pageNumber,
        side: "right",
        widthPt: halfWidth,
        heightPt: source.heightPt,
        clip: { xFraction: 0.5, widthFraction: 0.5 },
        isCover: false,
        isBackCover: false,
      });
    } else {
      pages.push({
        index: pages.length,
        sourcePage: source.pageNumber,
        side: "full",
        widthPt: source.widthPt,
        heightPt: source.heightPt,
        clip: { xFraction: 0, widthFraction: 1 },
        isCover: false,
        isBackCover: false,
      });
    }
  }

  if (pages.length > 0) {
    pages[0].isCover = true;
  }

  const contentLeafCount = pages.length;

  // Leaf geometry comes from the cover, which is never split.
  const leafWidthPt = pages[0]?.widthPt ?? 0;
  const leafHeightPt = pages[0]?.heightPt ?? 0;

  if (withBackCover && contentLeafCount > 0) {
    pages.push({
      index: pages.length,
      sourcePage: null,
      side: "full",
      widthPt: leafWidthPt,
      heightPt: leafHeightPt,
      clip: { xFraction: 0, widthFraction: 1 },
      isCover: false,
      isBackCover: true,
    });
  }

  return { pages, contentLeafCount, leafWidthPt, leafHeightPt };
}

/**
 * Source pages needed to draw a set of leaves, deduplicated.
 *
 * Both halves of a spread come from one render, so the viewer renders each
 * source page once and reuses it for both leaves.
 */
export function sourcePagesFor(pages: VirtualPage[]): number[] {
  const seen = new Set<number>();
  for (const page of pages) {
    if (page.sourcePage !== null) seen.add(page.sourcePage);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Leaves to keep rendered around the current position.
 *
 * Defaults follow spec section 6: two leaves behind, four ahead.
 */
export function windowAround(
  pages: VirtualPage[],
  currentIndex: number,
  behind = 2,
  ahead = 4,
): VirtualPage[] {
  const start = Math.max(0, currentIndex - behind);
  const end = Math.min(pages.length - 1, currentIndex + ahead);
  return pages.slice(start, end + 1);
}

/**
 * Human-facing position for the page counter.
 *
 * Counts content leaves so the reader sees "3 of 51", never the underlying
 * spread number, and never counts the synthetic back cover.
 */
export function leafLabel(
  map: VirtualPageMap,
  index: number,
): { current: number; total: number } {
  const clamped = Math.min(Math.max(index, 0), map.contentLeafCount - 1);
  return { current: clamped + 1, total: map.contentLeafCount };
}
