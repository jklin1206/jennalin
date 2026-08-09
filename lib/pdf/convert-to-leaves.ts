/**
 * Turn a PDF into book leaves, in the owner's browser.
 *
 * Never import this from a Server Component, and never from the public page:
 * it pulls in PDF.js, the worker, and the OpenJPEG WebAssembly build, none of
 * which a visitor should ever download. It is reached through one dynamic
 * import in the admin panel.
 *
 * This is `scripts/prerender-leaves.ts` moved into the browser. Phase 1
 * measured PDF.js rasterising this document at up to two seconds a leaf, so
 * the book is rendered once at publish time and every page turn afterwards is
 * an image swap. Doing it here rather than on the server is what keeps an
 * 85 MB file off a Vercel Function.
 *
 * The split itself comes from `buildVirtualPages`, the same pure function the
 * pre-render script and the viewer use, so the mapping cannot drift between
 * the three of them.
 */

import type { BookDescriptor, LeafDescriptor } from "@/lib/leaves/build-manifest";
import { MAX_LEAF_COUNT } from "@/lib/blob/paths";
import {
  loadPortfolioDocumentFromData,
  PdfLoadError,
  readSourcePageSizes,
  SpreadRenderer,
} from "./render-page";
import { buildVirtualPages } from "./virtual-pages";

/** Matches the pre-render script's defaults, so both produce the same book. */
export const RENDER_DPI = 165;
export const WEBP_QUALITY = 0.82;

/** Width of the inline stand-in shown while a leaf's image is still arriving. */
const PLACEHOLDER_WIDTH = 24;
const PLACEHOLDER_QUALITY = 0.6;

/** The colour of paper in the viewer, used behind the blurred stand-in. */
const PAPER = "#fbfaf7";

export type ConversionPhase = "reading" | "rendering";

export interface ConversionProgress {
  phase: ConversionPhase;
  /** Leaves finished. Zero while the document is still being read. */
  done: number;
  /** Leaves in the finished book, or zero before that is known. */
  total: number;
  /** Pages in the source PDF, once the document has been read. */
  sourcePageCount: number;
}

export interface ConvertedLeaf extends LeafDescriptor {
  /** WebP bytes, or null for the synthetic closing leaf, which has no image. */
  image: Blob | null;
}

export interface ConvertedBook extends BookDescriptor {
  leaves: ConvertedLeaf[];
}

export type ConversionFault =
  | "unsupported-browser"
  | "unreadable"
  | "password"
  | "empty"
  | "too-large"
  | "render";

export class ConversionError extends Error {
  constructor(
    message: string,
    readonly fault: ConversionFault,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ConversionError";
  }
}

export interface ConvertOptions {
  onProgress?: (progress: ConversionProgress) => void;
  signal?: AbortSignal;
  dpi?: number;
  quality?: number;
}

/**
 * Whether this browser can encode WebP from a canvas.
 *
 * `toBlob` silently falls back to PNG when it cannot, which would upload
 * megabytes of PNG under a `.webp` name and be rejected by the upload token's
 * content-type restriction with nothing to explain it. Better to say so first.
 */
function canEncodeWebp(): boolean {
  const probe = document.createElement("canvas");
  probe.width = 1;
  probe.height = 1;
  return probe.toDataURL("image/webp").startsWith("data:image/webp");
}

function encodeWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob && blob.type === "image/webp") resolve(blob);
        else
          reject(
            new ConversionError(
              "This browser could not encode the page images.",
              "unsupported-browser",
            ),
          );
      },
      "image/webp",
      quality,
    );
  });
}

/**
 * A very small blurred stand-in, inlined into the manifest.
 *
 * Lets a leaf show its own colour and composition the instant it is requested
 * rather than flashing empty paper while the full image arrives.
 */
function makePlaceholder(source: HTMLCanvasElement): string | null {
  const width = PLACEHOLDER_WIDTH;
  const height = Math.max(1, Math.round((source.height / source.width) * width));

  const tiny = document.createElement("canvas");
  tiny.width = width;
  tiny.height = height;
  const context = tiny.getContext("2d");
  if (!context) return null;

  // Paper first: the blur samples past the edge of the drawing, and over an
  // empty canvas that leaves the border half transparent.
  context.fillStyle = PAPER;
  context.fillRect(0, 0, width, height);
  // The pre-render script blurs after the downscale to take WebP's blocking
  // off an image this small. This is that step.
  context.filter = "blur(0.6px)";
  context.drawImage(source, 0, 0, width, height);

  const encoded = tiny.toDataURL("image/webp", PLACEHOLDER_QUALITY);
  tiny.width = 0;
  tiny.height = 0;
  return encoded.startsWith("data:image/webp") ? encoded : null;
}

/** Hand the main thread back so the progress the caller reports can paint. */
function yieldToPaint(): Promise<void> {
  // A timer rather than an animation frame: frames stop firing in a background
  // tab, and an owner who switches away mid-publish should still finish.
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function assertLive(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new ConversionError("The conversion was cancelled.", "render");
  }
}

/**
 * Convert a picked PDF into the leaves the viewer reads.
 *
 * Each source page is rasterised exactly once and both halves of a spread are
 * cut from that single render, which is the difference between 26 renders and
 * 51 for this document.
 *
 * @param file the PDF the owner selected
 * @returns every leaf in book order, with the geometry the manifest needs
 * @throws {ConversionError} for anything the owner can act on, with the
 *   underlying failure attached as `cause` rather than shown.
 */
export async function convertPdfToLeaves(
  file: File,
  options: ConvertOptions = {},
): Promise<ConvertedBook> {
  const {
    onProgress,
    signal,
    dpi = RENDER_DPI,
    quality = WEBP_QUALITY,
  } = options;

  if (!canEncodeWebp()) {
    throw new ConversionError(
      "This browser cannot produce the page images. Try Chrome, Edge, Firefox, or Safari 16 or newer.",
      "unsupported-browser",
    );
  }

  onProgress?.({ phase: "reading", done: 0, total: 0, sourcePageCount: 0 });

  const bytes = await file.arrayBuffer();
  assertLive(signal);

  let loaded: Awaited<ReturnType<typeof loadPortfolioDocumentFromData>>;
  try {
    loaded = await loadPortfolioDocumentFromData(bytes, signal);
  } catch (error) {
    if (error instanceof PdfLoadError && error.kind === "password") {
      throw new ConversionError(
        "That PDF is password protected. Remove the password and try again.",
        "password",
        { cause: error },
      );
    }
    throw new ConversionError(
      "That file could not be read as a PDF.",
      "unreadable",
      { cause: error },
    );
  }

  const renderer = new SpreadRenderer(loaded.doc, 1);

  try {
    const sizes = await readSourcePageSizes(loaded.doc);
    assertLive(signal);

    const map = buildVirtualPages(sizes);
    if (map.contentLeafCount === 0) {
      throw new ConversionError("That PDF has no pages.", "empty");
    }
    if (map.pages.length > MAX_LEAF_COUNT) {
      throw new ConversionError(
        `That PDF makes ${map.pages.length} pages, more than this site publishes.`,
        "too-large",
      );
    }

    const leafWidthPx = Math.round((map.leafWidthPt * dpi) / 72);
    const total = map.pages.length;
    onProgress?.({
      phase: "rendering",
      done: 0,
      total,
      sourcePageCount: sizes.length,
    });

    const leaves: ConvertedLeaf[] = [];
    let leafPixelWidth = 0;

    for (const page of map.pages) {
      assertLive(signal);

      if (page.isBackCover) {
        leaves.push({
          index: page.index,
          isCover: page.isCover,
          isBackCover: true,
          placeholder: null,
          image: null,
        });
      } else {
        const canvas = await renderer.renderLeaf(page, leafWidthPx);
        if (!canvas) {
          throw new ConversionError(
            `Page ${page.sourcePage ?? page.index + 1} could not be rendered.`,
            "render",
          );
        }

        leafPixelWidth = Math.max(leafPixelWidth, canvas.width);
        const image = await encodeWebp(canvas, quality);
        const placeholder = makePlaceholder(canvas);
        // The bitmap is several megabytes and is finished with; on a book this
        // long, holding them all would be hundreds of megabytes of canvas.
        canvas.width = 0;
        canvas.height = 0;

        leaves.push({
          index: page.index,
          isCover: page.isCover,
          isBackCover: false,
          placeholder,
          image,
        });
      }

      onProgress?.({
        phase: "rendering",
        done: leaves.length,
        total,
        sourcePageCount: sizes.length,
      });
      await yieldToPaint();
    }

    return {
      sourcePageCount: sizes.length,
      contentLeafCount: map.contentLeafCount,
      leafWidthPt: map.leafWidthPt,
      leafHeightPt: map.leafHeightPt,
      leafPixelWidth,
      leaves,
    };
  } finally {
    renderer.dispose();
    await loaded.destroy().catch(() => undefined);
  }
}
