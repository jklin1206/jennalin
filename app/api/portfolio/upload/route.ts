import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { currentOwner } from "@/lib/auth";
import { classifyUploadPathname, type UploadKind } from "@/lib/blob/paths";
import { readPublishTicket } from "@/lib/blob/publish-ticket";

export const runtime = "nodejs";

/**
 * Issue a Blob upload token, or refuse to.
 *
 * The browser uploads the book directly to Blob storage because an 85 MB PDF
 * cannot pass through a Vercel Function (spec section 12), so this endpoint is
 * the whole of the write authorisation for the store. Every token it issues is
 * narrowed to one exact object, one content type, and one size.
 *
 * The redirect in `proxy.ts` is not a boundary here: it only notices whether a
 * cookie exists. The session is verified again below, twice, because the token
 * this returns can write to a public bucket.
 */

interface UploadLimit {
  contentTypes: string[];
  maximumSizeInBytes: number;
  /** Multipart is worth its extra requests only for the source PDF. */
  allowsMultipart: boolean;
}

/**
 * Size ceilings are per object, not per publish. A leaf is a page image at
 * 165 DPI, so several megabytes is already generous; the PDF ceiling is the
 * 200 MB the specification sets.
 */
const LIMITS: Record<UploadKind, UploadLimit> = {
  leaf: {
    contentTypes: ["image/webp"],
    maximumSizeInBytes: 12 * 1024 * 1024,
    allowsMultipart: false,
  },
  manifest: {
    contentTypes: ["application/json"],
    maximumSizeInBytes: 8 * 1024 * 1024,
    allowsMultipart: false,
  },
  source: {
    contentTypes: ["application/pdf"],
    maximumSizeInBytes: 200 * 1024 * 1024,
    allowsMultipart: true,
  },
};

/** One hour, which has to outlast a single slow upload of the source PDF. */
const TOKEN_MINUTES = 60;

/** A refusal the owner is allowed to see, with nothing behind it. */
class UploadRefused extends Error {
  constructor(
    readonly status: number,
    readonly publicMessage: string,
    reason: string,
  ) {
    super(reason);
    this.name = "UploadRefused";
  }
}

export async function POST(request: Request) {
  // Checked here as well as inside onBeforeGenerateToken, because the SDK's
  // upload-completed event never reaches that callback.
  if (!(await currentOwner())) {
    return NextResponse.json(
      { error: "Your session has expired. Sign in again." },
      { status: 401 },
    );
  }

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }

  try {
    const result = await handleUpload({
      request,
      body,
      // No onUploadCompleted, and no callbackUrl in the response below. The SDK
      // only ever embeds a callback URL it derived itself or one returned from
      // here, so a client-supplied callback has no way in (spec section 13).
      onBeforeGenerateToken: async (pathname, clientPayload, multipart) => {
        if (!(await currentOwner())) {
          throw new UploadRefused(
            401,
            "Your session has expired. Sign in again.",
            "no owner session",
          );
        }

        // The folder comes from the signed ticket, never from the request, so
        // the browser cannot ask to write over the book that is already live.
        const publishId = await readPublishTicket(clientPayload);
        if (!publishId) {
          throw new UploadRefused(
            401,
            "This upload has expired. Start it again.",
            "invalid publish ticket",
          );
        }

        const kind = classifyUploadPathname(pathname, publishId);
        if (!kind) {
          throw new UploadRefused(400, "That file is not allowed.", "pathname refused");
        }

        const limit = LIMITS[kind];
        if (multipart && !limit.allowsMultipart) {
          throw new UploadRefused(400, "That file is not allowed.", "multipart refused");
        }

        return {
          allowedContentTypes: limit.contentTypes,
          maximumSizeInBytes: limit.maximumSizeInBytes,
          // The pathname is already exact; a random suffix would break the
          // manifest, and overwriting is how a live object would be replaced.
          addRandomSuffix: false,
          allowOverwrite: false,
          validUntil: Date.now() + TOKEN_MINUTES * 60_000,
        };
      },
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof UploadRefused) {
      console.warn(`[upload] refused: ${error.message}`);
      return NextResponse.json(
        { error: error.publicMessage },
        { status: error.status },
      );
    }
    // Anything else is the SDK or the store. Its message can mention token
    // configuration, so it is logged and never returned.
    console.error(
      `[upload] failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return NextResponse.json(
      { error: "The upload could not be authorised." },
      { status: 500 },
    );
  }
}
