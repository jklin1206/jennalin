/**
 * Assemble the manifest the viewer reads.
 *
 * The leaf images have to exist before the manifest can name them, so the
 * browser converts the book, uploads every leaf, and only then assembles this
 * from the URLs the store handed back. Kept apart from the conversion itself so
 * it is pure, and so it stays the single description of the manifest's shape
 * that `scripts/prerender-leaves.ts` also writes.
 */

import type { LeafManifest, LeafManifestEntry } from "./manifest";

/** One leaf, before it knows where its image ended up. */
export interface LeafDescriptor {
  index: number;
  isCover: boolean;
  /** The synthetic closing leaf, which is drawn in CSS and has no image. */
  isBackCover: boolean;
  placeholder: string | null;
}

export interface BookDescriptor {
  /** Pages in the source PDF, recorded for the admin panel and diagnostics. */
  sourcePageCount: number;
  contentLeafCount: number;
  leafWidthPt: number;
  leafHeightPt: number;
  /** Rendered width of one leaf in device pixels. */
  leafPixelWidth: number;
  leaves: LeafDescriptor[];
}

/**
 * Name every leaf's image and return the manifest to upload.
 *
 * @param book the converted book, in leaf order
 * @param urls image URL for each leaf index that has one
 * @throws if a content leaf has no URL, which would publish a book with a hole
 *   in it.
 */
export function assembleLeafManifest(
  book: BookDescriptor,
  urls: ReadonlyMap<number, string>,
): LeafManifest {
  const leaves: LeafManifestEntry[] = book.leaves.map((leaf) => {
    const file = leaf.isBackCover ? null : (urls.get(leaf.index) ?? null);
    if (!leaf.isBackCover && file === null) {
      throw new Error(`Leaf ${leaf.index} was never uploaded.`);
    }
    return {
      index: leaf.index,
      file,
      placeholder: leaf.isBackCover ? null : leaf.placeholder,
      isCover: leaf.isCover,
      isBackCover: leaf.isBackCover,
    };
  });

  return {
    generatedFromPageCount: book.sourcePageCount,
    contentLeafCount: book.contentLeafCount,
    leafWidthPt: book.leafWidthPt,
    leafHeightPt: book.leafHeightPt,
    leafPixelWidth: book.leafPixelWidth,
    leaves,
  };
}
