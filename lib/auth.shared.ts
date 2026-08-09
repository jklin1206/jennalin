/**
 * Values shared between server-only auth code and the proxy.
 *
 * `lib/auth.ts` imports `server-only`, which proxy.ts must not pull in, so the
 * cookie name lives here where both can reach it.
 */
export const SESSION_COOKIE_NAME = "jennalin_session";
