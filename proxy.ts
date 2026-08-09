import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth.shared";

/**
 * Sends signed-out visitors to the login page.
 *
 * This is a redirect for convenience, not the security boundary. It only checks
 * that a session cookie is present, never that it is valid. Every protected
 * page and route handler verifies the signature itself via `currentOwner()`.
 */
export function proxy(request: NextRequest) {
  const hasCookie = request.cookies.has(SESSION_COOKIE_NAME);
  if (!hasCookie) {
    const url = new URL("/admin/login", request.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Only guard the admin area, and never the login page itself.
  matcher: ["/admin", "/admin/((?!login).*)"],
};
