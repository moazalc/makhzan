import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

// Next.js 16: Middleware is now "proxy". This performs an optimistic session
// check (cookie presence only) to redirect unauthenticated users to /login.
// Full session validation still happens in Server Components / route handlers.
//
// It also mints the per-request correlation id: forwarded INBOUND so Server
// Components can read it (lib/request-context.ts) and echoed OUTBOUND so the
// browser — and therefore a user's bug report — carries the same value.
// Kept as a literal rather than imported from lib/request-context.ts, which is
// `server-only` and can't be pulled into the proxy runtime.
const REQUEST_ID_HEADER = "x-request-id";

export function proxy(request: NextRequest) {
  // Respect an id set by an upstream proxy (nginx) so a trace that starts at the
  // edge isn't broken here.
  const requestId = request.headers.get(REQUEST_ID_HEADER) ?? crypto.randomUUID();

  const sessionCookie = getSessionCookie(request);
  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    const redirect = NextResponse.redirect(loginUrl);
    redirect.headers.set(REQUEST_ID_HEADER, requestId);
    return redirect;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

export const config = {
  // Run on everything except the login page, Better Auth API routes, the
  // deliberately public endpoints, and Next.js internals / static assets.
  //
  // `api/public` is the sign-in page's own branding read. Without it here the
  // optimistic redirect below would bounce the request to /login — a 307 where
  // the page expects an image — and the logo would never load for exactly the
  // caller it exists for. Everything under that prefix must be safe to serve
  // with no session at all; see app/api/public/branding/logo/route.ts.
  matcher: [
    "/((?!login|api/auth|api/public|_next/static|_next/image|favicon.ico).*)",
  ],
};
