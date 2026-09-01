import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { clientFromHeaders, recordAuthEvent } from "@/lib/auth-events";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { THEME_COOKIE } from "@/lib/theme/config";
import { CALENDAR_COOKIE } from "@/lib/calendar/config";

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
  if (response.status < 400) return applyPreferenceCookies(response);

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

/**
 * Carry the signed-in user's stored locale/theme onto this device (spec §4.4).
 *
 * `getLocale()` already falls back to UserPreference when no cookie is present,
 * so this is not what makes a new device correct — it is what makes it correct
 * *without a query on every subsequent request*, and what corrects a device
 * carrying someone else's leftover cookie.
 *
 * Never throws: a preference lookup is not permitted to turn a successful
 * sign-in into a failed one.
 */
async function applyPreferenceCookies(response: Response): Promise<Response> {
  try {
    // Reading the body consumes it, so work on a clone and return the original.
    const body = (await response.clone().json().catch(() => null)) as
      | { user?: { id?: unknown } }
      | null;
    const userId = body?.user?.id;
    if (typeof userId !== "string") return response;

    const preference = await prisma.userPreference.findUnique({
      where: { userId },
      select: { locale: true, theme: true, calendar: true },
    });
    if (!preference) return response;

    const headers = new Headers(response.headers);
    const set = (name: string, value: string | null | undefined) => {
      if (!value) return;
      headers.append(
        "set-cookie",
        `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`,
      );
    };
    set(LOCALE_COOKIE, preference.locale);
    set(THEME_COOKIE, preference.theme);
    set(CALENDAR_COOKIE, preference.calendar);

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (error) {
    logger.error("failed to apply preference cookies", { error });
    return response;
  }
}
