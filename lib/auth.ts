import "server-only";

import { cookies } from "next/headers";
import { compare } from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";

/**
 * Owner-only sessions.
 *
 * There is exactly one account, configured through environment variables, so
 * this is a bcrypt comparison plus a signed cookie rather than an auth
 * framework. See docs/decisions.md for why Auth.js was not used.
 */

import { SESSION_COOKIE_NAME as COOKIE } from "./auth.shared";

const ISSUER = "jennalin";
const AUDIENCE = "jennalin-admin";
const SESSION_DAYS = 7;

function secret(): Uint8Array {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) {
    throw new Error(
      "AUTH_SECRET is missing or too short; expected at least 32 characters.",
    );
  }
  return new TextEncoder().encode(value);
}

/** Verify a submitted email and password against the configured owner. */
export async function verifyOwner(
  email: string,
  password: string,
): Promise<boolean> {
  const expectedEmail = process.env.ADMIN_EMAIL;
  const expectedHash = process.env.ADMIN_PASSWORD_HASH;
  if (!expectedEmail || !expectedHash) return false;

  // Always run the hash comparison so a wrong email and a wrong password cost
  // the same amount of time.
  const emailMatches =
    email.trim().toLowerCase() === expectedEmail.trim().toLowerCase();
  const passwordMatches = await compare(password, expectedHash);
  return emailMatches && passwordMatches;
}

export async function createSession(email: string): Promise<void> {
  const token = await new SignJWT({ email })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secret());

  const store = await cookies();
  store.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  store.delete(COOKIE);
}

/**
 * The signed-in owner's email, or null.
 *
 * Route protection alone is not enough (spec section 8), so every protected
 * route handler and page calls this directly.
 */
export async function currentOwner(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}



export { SESSION_COOKIE_NAME } from "./auth.shared";
