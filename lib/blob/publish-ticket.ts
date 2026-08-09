import "server-only";

import { jwtVerify, SignJWT } from "jose";
import { createPublishId, isPublishId } from "./paths";

/**
 * A publish session, as a signed ticket.
 *
 * The upload-token endpoint has to answer "which folder is this browser
 * allowed to write into?" on every one of the fifty-odd requests a publish
 * makes, and there is no database to remember the answer between them. So the
 * server mints the publish id once, hands the browser a short-lived signature
 * over it, and re-derives the id from that signature every time. The browser
 * never gets to name the folder it is writing into, which is the whole point:
 * a chosen id could be the id of the book that is currently live.
 *
 * Signed with `AUTH_SECRET` but under a different issuer and audience from the
 * session cookie, so neither can ever be presented as the other.
 */

const ISSUER = "jennalin";
const AUDIENCE = "jennalin-publish";

/**
 * How long one publish has to finish. Long enough for an 85 MB upload on a
 * poor connection, short enough that a ticket left in a closed tab expires.
 */
const TICKET_MINUTES = 120;

/**
 * Deliberately a copy of the reader in `lib/auth.ts` rather than an import:
 * that module owns sessions and exports nothing about its key, and a shared
 * accessor would widen the surface that can reach the signing secret.
 */
function secret(): Uint8Array {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) {
    throw new Error(
      "AUTH_SECRET is missing or too short; expected at least 32 characters.",
    );
  }
  return new TextEncoder().encode(value);
}

export interface PublishTicket {
  publishId: string;
  ticket: string;
  expiresAt: string;
}

/** Begin a publish session. The id is generated here and nowhere else. */
export async function issuePublishTicket(): Promise<PublishTicket> {
  const publishId = createPublishId();
  const expiresAt = new Date(Date.now() + TICKET_MINUTES * 60_000);

  const ticket = await new SignJWT({ publishId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(`${TICKET_MINUTES}m`)
    .sign(secret());

  return { publishId, ticket, expiresAt: expiresAt.toISOString() };
}

/**
 * The publish id a ticket carries, or null.
 *
 * @returns the id this browser may write under, or null for a ticket that is
 *   missing, expired, tampered with, or issued for something other than
 *   publishing.
 */
export async function readPublishTicket(
  ticket: unknown,
): Promise<string | null> {
  if (typeof ticket !== "string" || ticket.length === 0) return null;

  try {
    const { payload } = await jwtVerify(ticket, secret(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return isPublishId(payload.publishId) ? payload.publishId : null;
  } catch {
    return null;
  }
}
