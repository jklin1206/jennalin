import { describe, expect, it } from "vitest";
import {
  blobUrlIsUnder,
  classifyUploadPathname,
  createPublishId,
  CURRENT_POINTER_PATHNAME,
  formatPublishId,
  isPublishId,
  leafFilename,
  leafPathname,
  manifestPathname,
  MAX_LEAF_COUNT,
  publishPrefix,
  PUBLISH_ID_PATTERN,
  sanitizeSourceName,
  sourcePdfPathname,
} from "./paths";

const ID = "20260809153045-9f3ac10b";
const PREFIX = `portfolio/${ID}/`;

describe("formatPublishId", () => {
  it("stamps the instant in UTC so ids sort by publication order", () => {
    const earlier = formatPublishId(new Date("2026-08-09T15:30:45Z"), "9f3ac10b");
    const later = formatPublishId(new Date("2026-08-09T15:30:46Z"), "00000000");
    expect(earlier).toBe(ID);
    expect(later > earlier).toBe(true);
  });

  it("pads every field to a fixed width", () => {
    expect(formatPublishId(new Date("2026-01-02T03:04:05Z"), "abcdef01")).toBe(
      "20260102030405-abcdef01",
    );
  });

  it("refuses a suffix that is not eight hex characters", () => {
    const when = new Date("2026-08-09T15:30:45Z");
    expect(() => formatPublishId(when, "short")).toThrow();
    expect(() => formatPublishId(when, "9F3AC10B")).toThrow();
    expect(() => formatPublishId(when, "../../etc")).toThrow();
  });
});

describe("createPublishId", () => {
  it("produces an id in the documented format", () => {
    expect(createPublishId()).toMatch(PUBLISH_ID_PATTERN);
  });

  it("does not repeat itself within the same second", () => {
    const now = new Date("2026-08-09T15:30:45Z");
    const ids = new Set(
      Array.from({ length: 200 }, () => createPublishId(now)),
    );
    expect(ids.size).toBe(200);
  });
});

describe("isPublishId", () => {
  it("accepts the format and rejects everything shaped like an attack", () => {
    expect(isPublishId(ID)).toBe(true);
    for (const bad of [
      "",
      "current",
      "..",
      "../20260809153045-9f3ac10b",
      "20260809153045-9F3AC10B",
      "20260809153045-9f3ac10",
      "2026080915304-9f3ac10b",
      `${ID}/`,
      `${ID}\n`,
      null,
      42,
    ]) {
      expect(isPublishId(bad)).toBe(false);
    }
  });
});

describe("publishPrefix", () => {
  it("gives one folder per publish", () => {
    expect(publishPrefix(ID)).toBe(PREFIX);
  });

  it("refuses to build a prefix from anything but a real id", () => {
    expect(() => publishPrefix("../")).toThrow();
    expect(() => publishPrefix("")).toThrow();
  });

  it("never collides with the pointer that decides what is live", () => {
    expect(CURRENT_POINTER_PATHNAME.startsWith(publishPrefix(ID))).toBe(false);
  });
});

describe("leafFilename", () => {
  it("pads to the one spelling the allowlist accepts", () => {
    expect(leafFilename(0)).toBe("leaf-000.webp");
    expect(leafFilename(7)).toBe("leaf-007.webp");
    expect(leafFilename(51)).toBe("leaf-051.webp");
  });

  it("refuses an index outside the supported range", () => {
    expect(() => leafFilename(-1)).toThrow();
    expect(() => leafFilename(1.5)).toThrow();
    expect(() => leafFilename(MAX_LEAF_COUNT)).toThrow();
  });
});

describe("classifyUploadPathname", () => {
  it("accepts exactly the three shapes a publish writes", () => {
    expect(classifyUploadPathname(manifestPathname(ID), ID)).toBe("manifest");
    expect(classifyUploadPathname(sourcePdfPathname(ID), ID)).toBe("source");
    expect(classifyUploadPathname(leafPathname(ID, 0), ID)).toBe("leaf");
    expect(classifyUploadPathname(leafPathname(ID, 51), ID)).toBe("leaf");
  });

  it("refuses traversal out of the publish folder", () => {
    for (const bad of [
      `${PREFIX}../current.json`,
      `${PREFIX}../../secrets.json`,
      `${PREFIX}..%2Fcurrent.json`,
      `portfolio/..${ID}/leaf-000.webp`,
      `${PREFIX}sub/../leaf-000.webp`,
    ]) {
      expect(classifyUploadPathname(bad, ID)).toBeNull();
    }
  });

  it("refuses absolute paths, backslashes, and percent-encoding", () => {
    expect(classifyUploadPathname(`/${PREFIX}leaf-000.webp`, ID)).toBeNull();
    expect(classifyUploadPathname(`${PREFIX}leaf-000.webp\\x`, ID)).toBeNull();
    expect(classifyUploadPathname(`${PREFIX}leaf%2D000.webp`, ID)).toBeNull();
  });

  it("refuses control characters and whitespace", () => {
    expect(classifyUploadPathname(`${PREFIX}leaf-000.webp\u0000`, ID)).toBeNull();
    expect(classifyUploadPathname(`${PREFIX}leaf-000.webp\n`, ID)).toBeNull();
    expect(classifyUploadPathname(` ${PREFIX}leaf-000.webp`, ID)).toBeNull();
  });

  it("refuses another publish's folder, which is how the live book is protected", () => {
    const other = "20260101000000-aaaaaaaa";
    expect(classifyUploadPathname(leafPathname(other, 0), ID)).toBeNull();
    expect(classifyUploadPathname(manifestPathname(other), ID)).toBeNull();
  });

  it("refuses the pointer and anything outside the portfolio root", () => {
    expect(classifyUploadPathname(CURRENT_POINTER_PATHNAME, ID)).toBeNull();
    expect(classifyUploadPathname("portfolio/current.json", ID)).toBeNull();
    expect(classifyUploadPathname("robots.txt", ID)).toBeNull();
  });

  it("refuses nested paths inside the publish folder", () => {
    expect(classifyUploadPathname(`${PREFIX}nested/leaf-000.webp`, ID)).toBeNull();
    expect(classifyUploadPathname(`${PREFIX}`, ID)).toBeNull();
  });

  it("refuses any spelling of a leaf but the canonical one", () => {
    for (const bad of [
      "leaf-0.webp",
      "leaf-0001.webp",
      "leaf-000.WEBP",
      "leaf-000.png",
      "leaf-000.webp.pdf",
      "leaf--01.webp",
      "leaf-000.webp ",
    ]) {
      expect(classifyUploadPathname(`${PREFIX}${bad}`, ID)).toBeNull();
    }
  });

  it("refuses everything when the publish id itself is not valid", () => {
    expect(classifyUploadPathname("portfolio/../leaf-000.webp", "..")).toBeNull();
    expect(classifyUploadPathname(`${PREFIX}leaf-000.webp`, "")).toBeNull();
  });

  it("refuses a pathname long enough to be an attack on the matcher", () => {
    const long = `${PREFIX}${"a".repeat(400)}.webp`;
    expect(classifyUploadPathname(long, ID)).toBeNull();
  });

  it("refuses anything that is not a string", () => {
    expect(classifyUploadPathname(undefined, ID)).toBeNull();
    expect(classifyUploadPathname(["x"], ID)).toBeNull();
  });
});

describe("blobUrlIsUnder", () => {
  const base = `https://store.public.blob.vercel-storage.com/${PREFIX}`;

  it("accepts an object inside the publish folder", () => {
    expect(blobUrlIsUnder(`${base}leaf-000.webp`, PREFIX)).toBe(true);
    expect(blobUrlIsUnder(`${base}manifest.json`, PREFIX)).toBe(true);
  });

  it("rejects an object in another folder or another store path", () => {
    expect(
      blobUrlIsUnder(
        "https://store.public.blob.vercel-storage.com/portfolio/current.json",
        PREFIX,
      ),
    ).toBe(false);
    expect(
      blobUrlIsUnder(
        "https://store.public.blob.vercel-storage.com/other/leaf-000.webp",
        PREFIX,
      ),
    ).toBe(false);
  });

  it("rejects plain HTTP and anything that is not a URL", () => {
    expect(blobUrlIsUnder(`http://store/${PREFIX}leaf-000.webp`, PREFIX)).toBe(
      false,
    );
    expect(blobUrlIsUnder("javascript:alert(1)", PREFIX)).toBe(false);
    expect(blobUrlIsUnder(`/${PREFIX}leaf-000.webp`, PREFIX)).toBe(false);
    expect(blobUrlIsUnder(null, PREFIX)).toBe(false);
  });

  it("rejects an encoded escape out of the folder", () => {
    expect(
      blobUrlIsUnder(`${base}..%2F..%2Fcurrent.json`, PREFIX),
    ).toBe(false);
  });
});

describe("sanitizeSourceName", () => {
  it("keeps an ordinary filename intact", () => {
    expect(sanitizeSourceName("Lin_Portfolio.pdf")).toBe("Lin_Portfolio.pdf");
    expect(sanitizeSourceName("Portfolio 2026.pdf")).toBe("Portfolio 2026.pdf");
  });

  it("drops any directory the browser reported", () => {
    expect(sanitizeSourceName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeSourceName("C:\\Users\\jenna\\book.pdf")).toBe("book.pdf");
  });

  it("replaces characters that have no business in a filename", () => {
    expect(sanitizeSourceName("<script>.pdf")).toBe("script-.pdf");
    expect(sanitizeSourceName("book\u0000.pdf")).toBe("book.pdf");
  });

  it("falls back rather than returning nothing", () => {
    expect(sanitizeSourceName("")).toBe("portfolio.pdf");
    expect(sanitizeSourceName("...")).toBe("portfolio.pdf");
    expect(sanitizeSourceName(undefined)).toBe("portfolio.pdf");
    expect(sanitizeSourceName(12)).toBe("portfolio.pdf");
  });

  it("bounds the length", () => {
    expect(sanitizeSourceName(`${"a".repeat(400)}.pdf`)).toHaveLength(120);
  });
});
