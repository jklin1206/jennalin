import { describe, expect, it } from "vitest";
import {
  describeFileProblem,
  formatMegabytes,
  MAX_PDF_BYTES,
  type PickedFile,
} from "./source-file";

function picked(overrides: Partial<PickedFile> = {}): PickedFile {
  return {
    name: "Lin_Portfolio.pdf",
    size: 85 * 1024 * 1024,
    type: "application/pdf",
    ...overrides,
  };
}

describe("describeFileProblem", () => {
  it("accepts the real portfolio", () => {
    expect(describeFileProblem(picked())).toBeNull();
  });

  it("accepts a PDF the system reported no media type for", () => {
    expect(describeFileProblem(picked({ type: "" }))).toBeNull();
    expect(
      describeFileProblem(picked({ type: "application/octet-stream" })),
    ).toBeNull();
  });

  it("rejects anything that is not a PDF by type or extension", () => {
    expect(describeFileProblem(picked({ name: "book.zip", type: "" }))).toBe(
      "Choose a PDF.",
    );
    expect(
      describeFileProblem(picked({ name: "cover.png", type: "image/png" })),
    ).toBe("Choose a PDF.");
  });

  it("rejects an empty file", () => {
    expect(describeFileProblem(picked({ size: 0 }))).toBe("That file is empty.");
  });

  it("rejects a file past the published limit, and says both sizes", () => {
    const problem = describeFileProblem(picked({ size: MAX_PDF_BYTES + 1 }));
    expect(problem).toBe("That PDF is 200 MB. The limit is 200 MB.");
    expect(
      describeFileProblem(picked({ size: 260 * 1024 * 1024 })),
    ).toBe("That PDF is 260 MB. The limit is 200 MB.");
  });

  it("accepts a file exactly at the limit", () => {
    expect(describeFileProblem(picked({ size: MAX_PDF_BYTES }))).toBeNull();
  });
});

describe("formatMegabytes", () => {
  it("reports whole megabytes", () => {
    expect(formatMegabytes(85 * 1024 * 1024)).toBe("85 MB");
    expect(formatMegabytes(MAX_PDF_BYTES)).toBe("200 MB");
  });
});
