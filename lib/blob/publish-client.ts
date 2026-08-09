/**
 * Publish a new portfolio, from the owner's browser.
 *
 * Browser only, and loaded through a single dynamic import from the admin
 * panel: this module reaches PDF.js and the Blob client SDK, neither of which
 * belongs in any chunk a visitor downloads.
 *
 * The order is the whole design. Leaves, then the source PDF, then the
 * manifest that names them, and only then the pointer that makes the folder
 * live. Nothing overwrites anything, so a publish that stops half way leaves
 * the current portfolio untouched and its own folder as garbage the next
 * publish sweeps up.
 */

import { upload } from "@vercel/blob/client";
import { assembleLeafManifest } from "@/lib/leaves/build-manifest";
import {
  convertPdfToLeaves,
  ConversionError,
  type ConvertedBook,
} from "@/lib/pdf/convert-to-leaves";
import { leafPathname, manifestPathname, sourcePdfPathname } from "./paths";
import type { PortfolioPointer } from "./publication";
import { describeFileProblem } from "./source-file";

const START_ROUTE = "/api/portfolio/publish/start";
const UPLOAD_ROUTE = "/api/portfolio/upload";
const PUBLISH_ROUTE = "/api/portfolio/publish";

/**
 * Leaves uploaded at once.
 *
 * Each one costs a round trip for its token and another for its body, so
 * uploading in series would idle the connection for most of a minute. Four is
 * enough to keep it busy without burying a domestic uplink.
 */
const UPLOAD_CONCURRENCY = 4;

export type PublishPhase =
  | "starting"
  | "reading"
  | "converting"
  | "uploading"
  | "publishing";

export interface PublishProgress {
  phase: PublishPhase;
  /** Units finished in this phase. Fractional while the PDF is uploading. */
  done: number;
  /** Units in this phase, or zero when the phase has no meaningful count. */
  total: number;
  /** Pages in the source PDF, once it has been read. */
  sourcePageCount: number;
}

export interface PublishOutcome {
  pointer: PortfolioPointer;
  /** True when the new book is live but old objects could not be removed. */
  cleanupIncomplete: boolean;
}

export class PublishError extends Error {
  constructor(
    message: string,
    readonly phase: PublishPhase,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PublishError";
  }
}

interface StartedPublish {
  publishId: string;
  ticket: string;
}

async function postJson(
  route: string,
  body: unknown,
  phase: PublishPhase,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  } catch (error) {
    throw new PublishError(
      "Could not reach the server. Check your connection.",
      phase,
      { cause: error },
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof (payload as { error?: unknown } | null)?.error === "string"
        ? (payload as { error: string }).error
        : "Something went wrong. Try again.";
    throw new PublishError(message, phase);
  }
  return payload;
}

/**
 * Run `worker` over `items`, `limit` at a time, stopping at the first failure.
 *
 * The runners share a cursor rather than being handed slices, so one slow leaf
 * does not hold up the others.
 */
async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failure: unknown = null;

  const runner = async () => {
    while (failure === null) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      try {
        await worker(items[index]);
      } catch (error) {
        failure ??= error;
        return;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, runner),
  );
  if (failure !== null) throw failure;
}

function asUploadFailure(error: unknown): PublishError {
  if (error instanceof PublishError) return error;
  // The Blob client reports a refused token as one opaque message, so this
  // cannot say which of the reasons it was. It can say what to do about it.
  return new PublishError(
    "The upload stopped. Your session may have expired; sign in again and retry.",
    "uploading",
    { cause: error },
  );
}

/**
 * Convert, upload, and publish a PDF as the live portfolio.
 *
 * @param file the PDF the owner picked
 * @param options progress callback and a signal to abandon the publish
 * @returns the pointer now live, and whether cleanup finished
 * @throws {PublishError} always, for anything the owner should read
 */
export async function publishPortfolio(
  file: File,
  options: {
    onProgress?: (progress: PublishProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<PublishOutcome> {
  const { onProgress, signal } = options;
  const report = (progress: PublishProgress) => onProgress?.(progress);

  const problem = describeFileProblem(file);
  if (problem) throw new PublishError(problem, "starting");

  report({ phase: "starting", done: 0, total: 0, sourcePageCount: 0 });
  const started = (await postJson(START_ROUTE, {}, "starting")) as StartedPublish;
  if (!started?.publishId || !started?.ticket) {
    throw new PublishError("Could not start the upload. Try again.", "starting");
  }

  let book: ConvertedBook;
  try {
    book = await convertPdfToLeaves(file, {
      signal,
      onProgress: ({ phase, done, total, sourcePageCount }) =>
        report({
          phase: phase === "reading" ? "reading" : "converting",
          done,
          total,
          sourcePageCount,
        }),
    });
  } catch (error) {
    if (error instanceof ConversionError) {
      throw new PublishError(error.message, "converting", { cause: error });
    }
    throw new PublishError(
      "The PDF could not be converted. Try again.",
      "converting",
      { cause: error },
    );
  }

  const { publishId, ticket } = started;
  const imageLeaves = book.leaves.filter(
    (leaf): leaf is typeof leaf & { image: Blob } => leaf.image !== null,
  );
  // Every leaf, plus the source PDF and the manifest.
  const uploadTotal = imageLeaves.length + 2;
  let uploaded = 0;
  const advance = (fraction = 1) => {
    uploaded += fraction;
    report({
      phase: "uploading",
      done: uploaded,
      total: uploadTotal,
      sourcePageCount: book.sourcePageCount,
    });
  };

  report({
    phase: "uploading",
    done: 0,
    total: uploadTotal,
    sourcePageCount: book.sourcePageCount,
  });

  const urls = new Map<number, string>();
  try {
    await runWithConcurrency(imageLeaves, UPLOAD_CONCURRENCY, async (leaf) => {
      const result = await upload(leafPathname(publishId, leaf.index), leaf.image, {
        access: "public",
        contentType: "image/webp",
        handleUploadUrl: UPLOAD_ROUTE,
        clientPayload: ticket,
        abortSignal: signal,
      });
      urls.set(leaf.index, result.url);
      advance();
    });

    // The original document, kept as the download the viewer offers and as the
    // only copy of what the book was made from.
    let pdfReported = 0;
    await upload(sourcePdfPathname(publishId), file, {
      access: "public",
      contentType: "application/pdf",
      handleUploadUrl: UPLOAD_ROUTE,
      clientPayload: ticket,
      // The supplied portfolio is 85 MB; one request would be one failure away
      // from starting over.
      multipart: true,
      abortSignal: signal,
      onUploadProgress: ({ percentage }) => {
        const fraction = Math.min(percentage, 100) / 100;
        advance(fraction - pdfReported);
        pdfReported = fraction;
      },
    });
    advance(1 - pdfReported);

    // Last, so it can only ever name leaves that are already in the store.
    const manifest = assembleLeafManifest(book, urls);
    await upload(
      manifestPathname(publishId),
      new Blob([`${JSON.stringify(manifest, null, 2)}\n`], {
        type: "application/json",
      }),
      {
        access: "public",
        contentType: "application/json",
        handleUploadUrl: UPLOAD_ROUTE,
        clientPayload: ticket,
        abortSignal: signal,
      },
    );
    advance();
  } catch (error) {
    throw asUploadFailure(error);
  }

  report({
    phase: "publishing",
    done: 0,
    total: 0,
    sourcePageCount: book.sourcePageCount,
  });
  const result = (await postJson(
    PUBLISH_ROUTE,
    { ticket, sourceName: file.name },
    "publishing",
  )) as { pointer?: PortfolioPointer; cleanupIncomplete?: boolean };

  if (!result?.pointer) {
    throw new PublishError(
      "The portfolio could not be published. Try again.",
      "publishing",
    );
  }

  return {
    pointer: result.pointer,
    cleanupIncomplete: Boolean(result.cleanupIncomplete),
  };
}
