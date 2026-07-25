import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { clientFromHeaders, recordAuthEvent } from "@/lib/auth-events";

const handler = toNextJsHandler(auth);

export const GET = handler.GET;

/**
 * The Better Auth handler, wrapped so a FAILED sign-in leaves a trail.
 *
 * It cannot be done with an auth hook: the endpoint throws an `APIError`, so
 * neither the `after` hook nor the database hooks run. The response status is
 * the only reliable signal, and it is only visible out here.
 *
 * The attempted EMAIL is recorded on purpose — a burst of failures against one
 * address, or one address against many, is the brute-force signal and the whole
 * reason this row exists. The attempted password is never touched.
 */
export async function POST(request: Request): Promise<Response> {
  if (!new URL(request.url).pathname.endsWith("/sign-in/email")) {
    return handler.POST(request);
  }

  // The body is a one-shot stream: clone before the handler consumes it.
  const clone = request.clone();
  const response = await handler.POST(request);
  if (response.status < 400) return response;

  const body = (await clone.json().catch(() => null)) as { email?: unknown } | null;
  await recordAuthEvent({
    action: "auth.login.failed",
    result: "FORBIDDEN",
    entityType: "User",
    userEmail: typeof body?.email === "string" ? body.email : null,
    error: `HTTP ${response.status}`,
    ...clientFromHeaders(request.headers),
  });

  return response;
}
