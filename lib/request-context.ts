import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { logger, type Logger } from "./logger";

/**
 * The correlation id for the current request. `proxy.ts` mints it and forwards
 * it as `x-request-id` (also echoed on the response), so one id ties together
 * every log line a single page load or action produced — and the browser's copy
 * of it is what a user can quote in a bug report.
 *
 * Wrapped in React `cache()` for the same reason `getCurrentUser` is: repeated
 * reads within one request are free.
 *
 * Falls back to "-" rather than generating one, because a missing id means the
 * call happened outside a request (a script, a test) — inventing a value there
 * would imply a correlation that doesn't exist.
 */
export const getRequestId = cache(async (): Promise<string> => {
  try {
    return (await headers()).get(REQUEST_ID_HEADER) ?? "-";
  } catch {
    // `headers()` throws outside a request scope.
    return "-";
  }
});

export const REQUEST_ID_HEADER = "x-request-id";

/** A logger already bound to this request's id. Prefer this over bare `logger`. */
export const getLogger = cache(async (): Promise<Logger> => {
  return logger.child({ requestId: await getRequestId() });
});

export type ClientInfo = { ip: string | null; userAgent: string | null };

/**
 * Who the request came from, as far as the HTTP layer can tell. Recorded on
 * audit rows so a denial or a failed sign-in can be traced to a machine.
 *
 * `x-forwarded-for` first (self-hosted behind nginx, where the socket address
 * is always the proxy), taking the left-most entry — the original client.
 * Both fields are null outside a request, matching `getRequestId`'s reasoning:
 * a script has no client to name.
 */
export const getClientInfo = cache(async (): Promise<ClientInfo> => {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for");
    const ip =
      forwarded?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || null;
    return { ip: ip || null, userAgent: h.get("user-agent") };
  } catch {
    return { ip: null, userAgent: null };
  }
});
