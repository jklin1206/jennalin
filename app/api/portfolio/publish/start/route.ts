import { NextResponse } from "next/server";
import { currentOwner } from "@/lib/auth";
import { issuePublishTicket } from "@/lib/blob/publish-ticket";
import { isBlobConfigured } from "@/lib/portfolio";

export const runtime = "nodejs";

/**
 * Begin a publish.
 *
 * Hands the browser the folder it is about to fill, as a signed ticket. This
 * is the only place a publish id comes into existence; the upload-token and
 * promotion endpoints both re-derive it from the ticket rather than believing
 * a request that names one.
 */
export async function POST() {
  if (!(await currentOwner())) {
    return NextResponse.json(
      { error: "Your session has expired. Sign in again." },
      { status: 401 },
    );
  }

  if (!isBlobConfigured()) {
    return NextResponse.json(
      { error: "Publishing is not available on this deployment." },
      { status: 503 },
    );
  }

  try {
    const { publishId, ticket, expiresAt } = await issuePublishTicket();
    return NextResponse.json({ publishId, ticket, expiresAt });
  } catch (error) {
    // The cause is almost always a missing AUTH_SECRET, which the owner must
    // never see reflected back at them.
    console.error(
      `[publish] could not start: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return NextResponse.json(
      { error: "Could not start the upload. Try again." },
      { status: 500 },
    );
  }
}
