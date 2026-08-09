import { describe, expect, it } from "vitest";
import {
  buildVirtualPages,
  isSpread,
  leafLabel,
  sourcePagesFor,
  windowAround,
  type SourcePageSize,
} from "./virtual-pages";

/** The real Lin_Portfolio.pdf geometry: portrait cover, 25 landscape spreads. */
function realDocument(): SourcePageSize[] {
  const pages: SourcePageSize[] = [
    { pageNumber: 1, widthPt: 612, heightPt: 792 },
  ];
  for (let n = 2; n <= 26; n += 1) {
    pages.push({ pageNumber: n, widthPt: 1224, heightPt: 792 });
  }
  return pages;
}

describe("isSpread", () => {
  it("treats the portrait cover as a single leaf", () => {
    expect(isSpread({ pageNumber: 1, widthPt: 612, heightPt: 792 })).toBe(false);
  });

  it("treats a double-width landscape page as a spread", () => {
    expect(isSpread({ pageNumber: 2, widthPt: 1224, heightPt: 792 })).toBe(true);
  });

  it("does not divide by zero on a degenerate page", () => {
    expect(isSpread({ pageNumber: 1, widthPt: 612, heightPt: 0 })).toBe(false);
  });
});

describe("buildVirtualPages", () => {
  it("produces 51 content leaves for the supplied 26-page document", () => {
    const map = buildVirtualPages(realDocument());
    expect(map.contentLeafCount).toBe(51);
  });

  it("adds one synthetic back cover by default, giving an even leaf count", () => {
    const map = buildVirtualPages(realDocument());
    expect(map.pages).toHaveLength(52);
    expect(map.pages.at(-1)).toMatchObject({
      sourcePage: null,
      isBackCover: true,
    });
  });

  it("omits the back cover when asked", () => {
    const map = buildVirtualPages(realDocument(), { withBackCover: false });
    expect(map.pages).toHaveLength(51);
    expect(map.pages.some((p) => p.isBackCover)).toBe(false);
  });

  it("marks only the first leaf as the cover and leaves it whole", () => {
    const map = buildVirtualPages(realDocument());
    const covers = map.pages.filter((p) => p.isCover);
    expect(covers).toHaveLength(1);
    expect(covers[0]).toMatchObject({
      index: 0,
      sourcePage: 1,
      side: "full",
      widthPt: 612,
      heightPt: 792,
    });
  });

  it("orders each spread as left then right", () => {
    const map = buildVirtualPages(realDocument());
    // Leaf 0 is the cover, so source page 2 occupies leaves 1 and 2.
    expect(map.pages[1]).toMatchObject({ sourcePage: 2, side: "left" });
    expect(map.pages[2]).toMatchObject({ sourcePage: 2, side: "right" });
    expect(map.pages[3]).toMatchObject({ sourcePage: 3, side: "left" });
    expect(map.pages[4]).toMatchObject({ sourcePage: 3, side: "right" });
  });

  it("keeps source pages in ascending order across the whole book", () => {
    const map = buildVirtualPages(realDocument(), { withBackCover: false });
    const interior = map.pages.slice(1);
    const seen = interior.map((p) => p.sourcePage as number);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("gives every leaf identical dimensions", () => {
    const map = buildVirtualPages(realDocument());
    for (const page of map.pages) {
      expect(page.widthPt).toBe(612);
      expect(page.heightPt).toBe(792);
    }
    expect(map.leafWidthPt).toBe(612);
    expect(map.leafHeightPt).toBe(792);
  });

  it("clips spread halves to non-overlapping, exhaustive slices", () => {
    const map = buildVirtualPages(realDocument());
    const left = map.pages[1];
    const right = map.pages[2];
    expect(left.clip).toEqual({ xFraction: 0, widthFraction: 0.5 });
    expect(right.clip).toEqual({ xFraction: 0.5, widthFraction: 0.5 });
    expect(left.clip.xFraction + left.clip.widthFraction).toBe(
      right.clip.xFraction,
    );
    expect(right.clip.xFraction + right.clip.widthFraction).toBe(1);
  });

  it("assigns contiguous zero-based indices", () => {
    const map = buildVirtualPages(realDocument());
    map.pages.forEach((page, i) => expect(page.index).toBe(i));
  });

  it("returns an empty map for an empty document without throwing", () => {
    const map = buildVirtualPages([]);
    expect(map.pages).toEqual([]);
    expect(map.contentLeafCount).toBe(0);
    expect(map.leafWidthPt).toBe(0);
  });

  it("handles a document that is a single portrait page", () => {
    const map = buildVirtualPages(
      [{ pageNumber: 1, widthPt: 612, heightPt: 792 }],
      { withBackCover: false },
    );
    expect(map.pages).toHaveLength(1);
    expect(map.pages[0].isCover).toBe(true);
  });

  it("splits a leading landscape page rather than assuming page 1 is a cover", () => {
    const map = buildVirtualPages(
      [{ pageNumber: 1, widthPt: 1224, heightPt: 792 }],
      { withBackCover: false },
    );
    expect(map.pages).toHaveLength(2);
    expect(map.pages[0]).toMatchObject({ side: "left", isCover: true });
    expect(map.pages[1]).toMatchObject({ side: "right", isCover: false });
  });
});

describe("sourcePagesFor", () => {
  it("collapses both halves of a spread to a single render", () => {
    const map = buildVirtualPages(realDocument());
    // Leaves 1 and 2 are the two halves of source page 2.
    expect(sourcePagesFor(map.pages.slice(1, 3))).toEqual([2]);
  });

  it("ignores the synthetic back cover", () => {
    const map = buildVirtualPages(realDocument());
    expect(sourcePagesFor([map.pages.at(-1)!])).toEqual([]);
  });

  it("returns ascending, deduplicated source pages", () => {
    const map = buildVirtualPages(realDocument());
    expect(sourcePagesFor(map.pages.slice(0, 5))).toEqual([1, 2, 3]);
  });
});

describe("windowAround", () => {
  it("keeps two leaves behind and four ahead", () => {
    const map = buildVirtualPages(realDocument());
    const window = windowAround(map.pages, 10);
    expect(window[0].index).toBe(8);
    expect(window.at(-1)!.index).toBe(14);
  });

  it("clamps at the start of the book", () => {
    const map = buildVirtualPages(realDocument());
    expect(windowAround(map.pages, 0)[0].index).toBe(0);
  });

  it("clamps at the end of the book", () => {
    const map = buildVirtualPages(realDocument());
    const last = map.pages.length - 1;
    expect(windowAround(map.pages, last).at(-1)!.index).toBe(last);
  });
});

describe("leafLabel", () => {
  it("is one-based and counts only content leaves", () => {
    const map = buildVirtualPages(realDocument());
    expect(leafLabel(map, 0)).toEqual({ current: 1, total: 51 });
    expect(leafLabel(map, 50)).toEqual({ current: 51, total: 51 });
  });

  it("never reports the synthetic back cover as leaf 52", () => {
    const map = buildVirtualPages(realDocument());
    expect(leafLabel(map, 51)).toEqual({ current: 51, total: 51 });
  });

  it("clamps a negative index", () => {
    const map = buildVirtualPages(realDocument());
    expect(leafLabel(map, -3)).toEqual({ current: 1, total: 51 });
  });
});
