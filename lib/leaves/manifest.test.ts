import { describe, expect, it } from "vitest";
import {
  leafPosition,
  leafWindow,
  type LeafManifest,
  type LeafManifestEntry,
} from "./manifest";

/**
 * A manifest shaped like the real one: 51 content leaves plus a synthetic
 * closing leaf, the cover standing alone and the rest facing in pairs.
 */
function book(contentLeaves = 51, withBackCover = true): LeafManifest {
  const leaves: LeafManifestEntry[] = [];
  for (let i = 0; i < contentLeaves; i += 1) {
    leaves.push({
      index: i,
      file: `/leaves/leaf-${i}.webp`,
      placeholder: null,
      isCover: i === 0,
      isBackCover: false,
    });
  }
  if (withBackCover) {
    leaves.push({
      index: leaves.length,
      file: null,
      placeholder: null,
      isCover: false,
      isBackCover: true,
    });
  }
  return {
    generatedFromPageCount: 26,
    contentLeafCount: contentLeaves,
    leafWidthPt: 612,
    leafHeightPt: 792,
    leafPixelWidth: 1403,
    leaves,
  };
}

describe("leafPosition", () => {
  it("counts the cover as one page, alone, even in a spread", () => {
    expect(leafPosition(book(), 0, true)).toMatchObject({
      text: "1",
      total: 51,
      announcement: "Page 1 of 51",
    });
  });

  it("reports both leaves the reader can see in a spread", () => {
    expect(leafPosition(book(), 1, true)).toMatchObject({
      text: "2–3",
      announcement: "Pages 2 and 3 of 51",
    });
    // The last spread must not stop short of the final page.
    expect(leafPosition(book(), 49, true)).toMatchObject({
      text: "50–51",
      announcement: "Pages 50 and 51 of 51",
    });
  });

  it("reports one page at a time when only one is showing", () => {
    expect(leafPosition(book(), 1, false)).toMatchObject({
      text: "2",
      announcement: "Page 2 of 51",
    });
    expect(leafPosition(book(), 50, false)).toMatchObject({
      text: "51",
      announcement: "Page 51 of 51",
    });
  });

  it("names the closing leaf rather than claiming a page for it", () => {
    const position = leafPosition(book(), 51, true);
    expect(position.text).toBe("End");
    expect(position.total).toBeNull();
    expect(position.announcement).toBe("Back cover");
  });

  it("does not pair a content leaf with the closing leaf", () => {
    // 50 content leaves plus a closing leaf: index 49 faces the back cover.
    const even = book(50);
    expect(leafPosition(even, 49, true)).toMatchObject({
      text: "50",
      total: 50,
    });
  });

  it("clamps an index outside the book", () => {
    expect(leafPosition(book(), -4, false).text).toBe("1");
  });

  it("says nothing about an empty book", () => {
    expect(leafPosition(book(0, false), 0, true)).toEqual({
      text: "",
      total: null,
      announcement: "",
    });
  });
});

describe("leafWindow", () => {
  it("keeps two leaves behind and four ahead", () => {
    const leaves = book().leaves;
    const window = leafWindow(leaves, 10);
    expect(window[0].index).toBe(8);
    expect(window.at(-1)!.index).toBe(14);
  });

  it("clamps at both ends of the book", () => {
    const leaves = book().leaves;
    expect(leafWindow(leaves, 0)[0].index).toBe(0);
    const last = leaves.length - 1;
    expect(leafWindow(leaves, last).at(-1)!.index).toBe(last);
  });
});
