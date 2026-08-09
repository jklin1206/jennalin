import { describe, expect, it } from "vitest";
import {
  assembleLeafManifest,
  type BookDescriptor,
  type LeafDescriptor,
} from "./build-manifest";

const BASE =
  "https://store.public.blob.vercel-storage.com/portfolio/20260809153045-9f3ac10b/";

/** The real document: 26 source pages, 51 content leaves, one closing leaf. */
function book(): BookDescriptor {
  const leaves: LeafDescriptor[] = Array.from(
    { length: 51 },
    (_unused, index) => ({
      index,
      isCover: index === 0,
      isBackCover: false,
      placeholder: `data:image/webp;base64,leaf${index}`,
    }),
  );
  leaves.push({
    index: 51,
    isCover: false,
    isBackCover: true,
    placeholder: null,
  });
  return {
    sourcePageCount: 26,
    contentLeafCount: 51,
    leafWidthPt: 612,
    leafHeightPt: 792,
    leafPixelWidth: 1403,
    leaves,
  };
}

function urls(count = 51): Map<number, string> {
  return new Map(
    Array.from({ length: count }, (_unused, index) => [
      index,
      `${BASE}leaf-${String(index).padStart(3, "0")}.webp`,
    ]),
  );
}

describe("assembleLeafManifest", () => {
  it("writes the same shape the pre-render script writes", () => {
    const manifest = assembleLeafManifest(book(), urls());
    expect(Object.keys(manifest)).toEqual([
      "generatedFromPageCount",
      "contentLeafCount",
      "leafWidthPt",
      "leafHeightPt",
      "leafPixelWidth",
      "leaves",
    ]);
    expect(manifest).toMatchObject({
      generatedFromPageCount: 26,
      contentLeafCount: 51,
      leafWidthPt: 612,
      leafHeightPt: 792,
      leafPixelWidth: 1403,
    });
    expect(Object.keys(manifest.leaves[0])).toEqual([
      "index",
      "file",
      "placeholder",
      "isCover",
      "isBackCover",
    ]);
  });

  it("names every content leaf and marks the cover", () => {
    const manifest = assembleLeafManifest(book(), urls());
    expect(manifest.leaves).toHaveLength(52);
    expect(manifest.leaves[0]).toEqual({
      index: 0,
      file: `${BASE}leaf-000.webp`,
      placeholder: "data:image/webp;base64,leaf0",
      isCover: true,
      isBackCover: false,
    });
    expect(manifest.leaves[50].file).toBe(`${BASE}leaf-050.webp`);
  });

  it("leaves the closing leaf without an image, as the viewer expects", () => {
    const manifest = assembleLeafManifest(book(), urls());
    expect(manifest.leaves.at(-1)).toEqual({
      index: 51,
      file: null,
      placeholder: null,
      isCover: false,
      isBackCover: true,
    });
  });

  it("refuses to publish a book with a hole in it", () => {
    const incomplete = urls();
    incomplete.delete(17);
    expect(() => assembleLeafManifest(book(), incomplete)).toThrow(
      /Leaf 17 was never uploaded/,
    );
  });

  it("handles a book that needed no closing leaf", () => {
    const even: BookDescriptor = {
      ...book(),
      contentLeafCount: 2,
      leaves: [
        { index: 0, isCover: true, isBackCover: false, placeholder: null },
        { index: 1, isCover: false, isBackCover: false, placeholder: null },
      ],
    };
    const manifest = assembleLeafManifest(even, urls(2));
    expect(manifest.leaves).toHaveLength(2);
    expect(manifest.leaves.some((leaf) => leaf.isBackCover)).toBe(false);
  });
});
