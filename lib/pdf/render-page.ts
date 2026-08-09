/**
 * Browser-only PDF.js access.
 *
 * Never import this from a Server Component. It touches `window` and pulls in
 * the PDF.js worker.
 *
 * A landscape source page is one spread, and both of its leaves come from a
 * single render. The renderer therefore caches by *source page* and hands out
 * half-slices, so turning from the left leaf to the right leaf costs nothing.
 */

import type {
  DocumentInitParameters,
  PDFDocumentProxy,
  RenderTask,
} from "pdfjs-dist/types/src/display/api";
import type { SourcePageSize, VirtualPage } from "./virtual-pages";

type PdfJsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJsModule> | null = null;

/**
 * Runtime assets copied out of `pdfjs-dist` by `npm run sync:pdfjs-assets`.
 *
 * These are not optional for this document: it embeds JPEG 2000 imagery, and a
 * missing `wasmUrl` degrades silently to pages with holes in them.
 */
export const PDFJS_ASSETS = {
  worker: "/pdf.worker.min.mjs",
  wasm: "/pdfjs/wasm/",
  iccs: "/pdfjs/iccs/",
  cMaps: "/pdfjs/cmaps/",
  standardFonts: "/pdfjs/standard_fonts/",
} as const;

/** Load PDF.js once and point it at the worker vendored into /public. */
async function getPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_ASSETS.worker;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

/**
 * Cap on a single canvas so mobile Safari does not silently drop it. iOS
 * enforces both a per-canvas area limit and a total canvas memory budget, and
 * a blank page is a far worse failure than a slightly soft one.
 */
export const MAX_CANVAS_PIXELS = 8_000_000;

export class PdfLoadError extends Error {
  constructor(
    message: string,
    readonly kind:
      | "network"
      | "password"
      | "corrupt"
      | "unsupported"
      | "unknown",
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PdfLoadError";
  }
}

export interface LoadedPortfolio {
  doc: PDFDocumentProxy;
  /** Tears down the document and its worker. Owned by the loading task. */
  destroy: () => Promise<void>;
}

/**
 * This portfolio embeds JPEG 2000 images, which PDF.js decodes through a
 * WebAssembly build of OpenJPEG. Without these the images fail to decode and
 * the page renders incomplete, with only a console warning to say so.
 */
const DOCUMENT_ASSETS = {
  wasmUrl: PDFJS_ASSETS.wasm,
  iccUrl: PDFJS_ASSETS.iccs,
  cMapUrl: PDFJS_ASSETS.cMaps,
  cMapPacked: true,
  standardFontDataUrl: PDFJS_ASSETS.standardFonts,
} as const;

async function openDocument(
  source: DocumentInitParameters,
  signal?: AbortSignal,
): Promise<LoadedPortfolio> {
  const pdfjs = await getPdfJs();
  const task = pdfjs.getDocument({ ...source, ...DOCUMENT_ASSETS });

  signal?.addEventListener("abort", () => void task.destroy(), { once: true });

  try {
    const doc = await task.promise;
    return { doc, destroy: () => task.destroy() };
  } catch (error) {
    throw asLoadError(error);
  }
}

/**
 * Open the portfolio over the network.
 *
 * `disableAutoFetch` is the important part: without it PDF.js quietly
 * back-fills the entire file in the background, which for this document means
 * pulling 85 MB even though the reader only ever looks at a few spreads.
 */
export async function loadPortfolioDocument(
  url: string,
  signal?: AbortSignal,
): Promise<LoadedPortfolio> {
  return openDocument(
    {
      url,
      disableAutoFetch: true,
      disableStream: false,
      rangeChunkSize: 262_144,
    },
    signal,
  );
}

/**
 * Open a PDF the owner just picked, from bytes already in memory.
 *
 * Range loading has nothing to work with here, and the publish flow reads
 * every page anyway, so the whole file is handed over at once. PDF.js may
 * detach the buffer; the upload sends the original `File`, not this copy.
 */
export async function loadPortfolioDocumentFromData(
  data: ArrayBuffer,
  signal?: AbortSignal,
): Promise<LoadedPortfolio> {
  return openDocument({ data }, signal);
}

function asLoadError(error: unknown): PdfLoadError {
  const name = (error as { name?: string } | null)?.name ?? "";
  const message =
    (error as { message?: string } | null)?.message ?? "Failed to load the PDF.";

  if (name === "PasswordException") {
    return new PdfLoadError("This PDF is password protected.", "password", {
      cause: error,
    });
  }
  if (name === "InvalidPDFException") {
    return new PdfLoadError("This PDF is corrupt or unreadable.", "corrupt", {
      cause: error,
    });
  }
  if (name === "UnknownErrorException" || name === "FormatError") {
    return new PdfLoadError("This PDF format is unsupported.", "unsupported", {
      cause: error,
    });
  }
  if (name === "MissingPDFException" || name === "UnexpectedResponseException") {
    return new PdfLoadError("The portfolio could not be downloaded.", "network", {
      cause: error,
    });
  }
  return new PdfLoadError(message, "unknown", { cause: error });
}

/** Read every page's dimensions so the virtual-page map can be built. */
export async function readSourcePageSizes(
  doc: PDFDocumentProxy,
): Promise<SourcePageSize[]> {
  const sizes: SourcePageSize[] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    sizes.push({
      pageNumber,
      widthPt: viewport.width,
      heightPt: viewport.height,
    });
    page.cleanup();
  }
  return sizes;
}

interface CacheEntry {
  canvas: HTMLCanvasElement;
  widthPx: number;
}

/**
 * Renders source pages and slices them into leaf canvases.
 *
 * Keeps a small LRU of rendered source pages. Entries are keyed by page number
 * and only reused when the requested width still matches, so a resize
 * re-renders at the new resolution instead of upscaling a stale bitmap.
 */
export class SpreadRenderer {
  private readonly cache = new Map<number, CacheEntry>();
  private readonly inFlight = new Map<number, RenderTask>();
  private disposed = false;

  constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly maxCachedPages = 8,
  ) {}

  /** Drop cached renders that no longer match the requested width. */
  invalidateForWidthChange(widthPx: number): void {
    for (const [pageNumber, entry] of this.cache) {
      if (entry.widthPx !== widthPx) this.cache.delete(pageNumber);
    }
  }

  /** Abort any render not needed by the current window. */
  cancelExcept(keepPages: Iterable<number>): void {
    const keep = new Set(keepPages);
    for (const [pageNumber, task] of this.inFlight) {
      if (!keep.has(pageNumber)) {
        task.cancel();
        this.inFlight.delete(pageNumber);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const task of this.inFlight.values()) task.cancel();
    this.inFlight.clear();
    for (const entry of this.cache.values()) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    this.cache.clear();
  }

  /**
   * Draw one leaf.
   *
   * `leafWidthPx` is the device-pixel width of the leaf itself; a spread is
   * rendered at twice that so each half lands at full resolution.
   */
  async renderLeaf(
    leaf: VirtualPage,
    leafWidthPx: number,
  ): Promise<HTMLCanvasElement | null> {
    if (this.disposed || leaf.sourcePage === null) return null;

    const sourceWidthPx = Math.round(leafWidthPx / leaf.clip.widthFraction);
    const spread = await this.renderSourcePage(leaf.sourcePage, sourceWidthPx);
    if (!spread || this.disposed) return null;

    const sx = Math.round(spread.width * leaf.clip.xFraction);
    const sw = Math.round(spread.width * leaf.clip.widthFraction);

    const leafCanvas = document.createElement("canvas");
    leafCanvas.width = sw;
    leafCanvas.height = spread.height;
    const ctx = leafCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(spread, sx, 0, sw, spread.height, 0, 0, sw, spread.height);
    return leafCanvas;
  }

  private async renderSourcePage(
    pageNumber: number,
    targetWidthPx: number,
  ): Promise<HTMLCanvasElement | null> {
    const cached = this.cache.get(pageNumber);
    if (cached && cached.widthPx === targetWidthPx) {
      // Refresh LRU position.
      this.cache.delete(pageNumber);
      this.cache.set(pageNumber, cached);
      return cached.canvas;
    }

    const page = await this.doc.getPage(pageNumber);
    if (this.disposed) return null;

    const base = page.getViewport({ scale: 1 });
    let scale = targetWidthPx / base.width;

    // Respect the canvas ceiling, shrinking uniformly if the spread is too big.
    const projected = base.width * scale * (base.height * scale);
    if (projected > MAX_CANVAS_PIXELS) {
      scale *= Math.sqrt(MAX_CANVAS_PIXELS / projected);
    }

    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    this.inFlight.get(pageNumber)?.cancel();
    const task = page.render({ canvas, viewport });
    this.inFlight.set(pageNumber, task);

    try {
      await task.promise;
    } catch (error) {
      if ((error as { name?: string })?.name === "RenderingCancelledException") {
        return null;
      }
      throw error;
    } finally {
      if (this.inFlight.get(pageNumber) === task) {
        this.inFlight.delete(pageNumber);
      }
      page.cleanup();
    }

    if (this.disposed) return null;

    this.cache.set(pageNumber, { canvas, widthPx: targetWidthPx });
    this.evict();
    return canvas;
  }

  /** Free the least recently used renders once the cache is over budget. */
  private evict(): void {
    while (this.cache.size > this.maxCachedPages) {
      const oldest = this.cache.keys().next();
      if (oldest.done) break;
      const entry = this.cache.get(oldest.value);
      if (entry) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
      this.cache.delete(oldest.value);
    }
  }
}
