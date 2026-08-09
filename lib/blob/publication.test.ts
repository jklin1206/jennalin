import { describe, expect, it } from "vitest";
import type { LeafManifest } from "@/lib/leaves/manifest";
import {
  checkPublishedManifest,
  LOCAL_SOURCES,
  parsePortfolioPointer,
  resolvePortfolioSources,
  type PortfolioPointer,
} from "./publication";

const ID = "20260809153045-9f3ac10b";
const PREFIX = `portfolio/${ID}/`;
const BASE = `https://store.public.blob.vercel-storage.com/${PREFIX}`;

function pointer(overrides: Partial<PortfolioPointer> = {}): PortfolioPointer {
  return {
    publishId: ID,
    manifestUrl: `${BASE}manifest.json`,
    pdfUrl: `${BASE}source.pdf`,
    publishedAt: "2026-08-09T15:30:45.000Z",
    sourceName: "Lin_Portfolio.pdf",
    leafCount: 51,
    ...overrides,
  };
}

/** A manifest shaped like the one the real document produces. */
function manifest(overrides: Partial<LeafManifest> = {}): LeafManifest {
  const leaves = Array.from({ length: 51 }, (_unused, index) => ({
    index,
    file: `${BASE}leaf-${String(index).padStart(3, "0")}.webp`,
    placeholder: "data:image/webp;base64,UklGRk4A",
    isCover: index === 0,
    isBackCover: false,
  }));
  leaves.push({
    index: 51,
    file: null as unknown as string,
    placeholder: null as unknown as string,
    isCover: false,
    isBackCover: true,
  });
  return {
    generatedFromPageCount: 26,
    contentLeafCount: 51,
    leafWidthPt: 612,
    leafHeightPt: 792,
    leafPixelWidth: 1403,
    leaves,
    ...overrides,
  };
}

function storedUrls(from: LeafManifest = manifest()): Set<string> {
  const urls = from.leaves
    .map((leaf) => leaf.file)
    .filter((file): file is string => file !== null);
  return new Set([...urls, `${BASE}manifest.json`, `${BASE}source.pdf`]);
}

describe("parsePortfolioPointer", () => {
  it("accepts a pointer this application wrote", () => {
    expect(parsePortfolioPointer(pointer())).toEqual(pointer());
  });

  it("survives being handed nothing at all", () => {
    for (const bad of [null, undefined, "", 7, [], "not json"]) {
      expect(parsePortfolioPointer(bad)).toBeNull();
    }
  });

  it("rejects a publish id that is not the documented format", () => {
    expect(parsePortfolioPointer(pointer({ publishId: "../live" }))).toBeNull();
    expect(parsePortfolioPointer(pointer({ publishId: "" }))).toBeNull();
  });

  it("rejects URLs that resolve outside the folder the id names", () => {
    expect(
      parsePortfolioPointer(
        pointer({ manifestUrl: "https://elsewhere.example/manifest.json" }),
      ),
    ).toBeNull();
    expect(
      parsePortfolioPointer(
        pointer({
          pdfUrl:
            "https://store.public.blob.vercel-storage.com/portfolio/20260101000000-aaaaaaaa/source.pdf",
        }),
      ),
    ).toBeNull();
  });

  it("rejects a URL that is not HTTPS", () => {
    expect(
      parsePortfolioPointer(
        pointer({ manifestUrl: `http://store/${PREFIX}manifest.json` }),
      ),
    ).toBeNull();
  });

  it("rejects a leaf count that could not describe a book", () => {
    for (const leafCount of [0, -1, 1.5, 100_000, Number.NaN]) {
      expect(parsePortfolioPointer(pointer({ leafCount }))).toBeNull();
    }
  });

  it("rejects an unreadable timestamp or an empty filename", () => {
    expect(parsePortfolioPointer(pointer({ publishedAt: "never" }))).toBeNull();
    expect(parsePortfolioPointer(pointer({ sourceName: "  " }))).toBeNull();
  });
});

describe("resolvePortfolioSources", () => {
  it("reads the published book when there is a pointer", () => {
    expect(resolvePortfolioSources(pointer())).toEqual({
      manifestUrl: `${BASE}manifest.json`,
      pdfUrl: `${BASE}source.pdf`,
      origin: "blob",
    });
  });

  it("falls back to the pre-rendered copy in /public", () => {
    expect(resolvePortfolioSources(null)).toEqual(LOCAL_SOURCES);
    expect(LOCAL_SOURCES.manifestUrl).toBe("/leaves/manifest.json");
    expect(LOCAL_SOURCES.pdfUrl).toBe("/portfolio.pdf");
  });
});

describe("checkPublishedManifest", () => {
  it("accepts a book whose every leaf is in the store", () => {
    expect(checkPublishedManifest(manifest(), storedUrls(), ID)).toEqual({
      ok: true,
      leafCount: 51,
    });
  });

  it("rejects a manifest that is not one", () => {
    for (const bad of [null, "{}", { leaves: "no" }, { leaves: [] }]) {
      expect(checkPublishedManifest(bad, storedUrls(), ID).ok).toBe(false);
    }
  });

  it("rejects a leaf that points outside this publish", () => {
    const book = manifest();
    book.leaves[3].file = "https://elsewhere.example/leaf-003.webp";
    expect(checkPublishedManifest(book, storedUrls(), ID)).toEqual({
      ok: false,
      reason: "leaf-outside-publish",
    });
  });

  it("rejects a leaf the store never received", () => {
    const book = manifest();
    const urls = storedUrls(book);
    urls.delete(book.leaves[10].file as string);
    expect(checkPublishedManifest(book, urls, ID)).toEqual({
      ok: false,
      reason: "leaf-missing-from-store",
    });
  });

  it("rejects a placeholder that is a URL rather than inline data", () => {
    const book = manifest();
    book.leaves[0].placeholder = "https://elsewhere.example/tracker.gif";
    expect(checkPublishedManifest(book, storedUrls(book), ID)).toEqual({
      ok: false,
      reason: "unsafe-placeholder",
    });
  });

  it("rejects a manifest whose own count disagrees with its leaves", () => {
    const book = manifest({ contentLeafCount: 12 });
    expect(checkPublishedManifest(book, storedUrls(), ID)).toEqual({
      ok: false,
      reason: "count-mismatch",
    });
  });

  it("rejects a book with no images in it", () => {
    const book = manifest();
    for (const leaf of book.leaves) leaf.file = null;
    expect(checkPublishedManifest(book, storedUrls(), ID)).toEqual({
      ok: false,
      reason: "empty-manifest",
    });
  });

  it("rejects more leaves than this site publishes", () => {
    const leaves = Array.from({ length: 1001 }, (_unused, index) => ({
      index,
      file: `${BASE}leaf-${String(index).padStart(3, "0")}.webp`,
      placeholder: null,
      isCover: index === 0,
      isBackCover: false,
    }));
    expect(
      checkPublishedManifest(manifest({ leaves }), storedUrls(), ID),
    ).toEqual({ ok: false, reason: "too-many-leaves" });
  });
});
