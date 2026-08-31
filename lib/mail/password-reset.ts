import "server-only";
import { PASSWORD_RESET_TTL_SECONDS } from "@/lib/auth-config";
import { logger } from "@/lib/logger";
import { orgName } from "@/lib/org-name";
import { localeForUser } from "@/lib/preferences";
import { prisma } from "@/lib/prisma";
import { getOrganizationName } from "@/modules/organization/service";
import { sendMail } from "./index";
import { renderTemplate } from "./render";

// ---------------------------------------------------------------------------
// Composing the password-reset email (spec §7.1). Kept out of lib/auth.ts and
// imported dynamically from there — see the note on `sendResetPassword` for the
// import cycle that forces it.
// ---------------------------------------------------------------------------

export type ResetRecipient = { id: string; email: string; name?: string | null };

export async function sendPasswordResetEmail(input: {
  user: ResetRecipient;
  /** Better Auth's callback URL. Single-use, and it expires. */
  url: string;
}): Promise<void> {
  const { user, url } = input;

  // Better Auth looks the account up by address and stops there; whether the
  // account is still ALLOWED to sign in is this app's rule, so it is checked
  // here. Handing a freshly-offboarded user a working password would be a
  // re-entry path, and telling them their reset "worked" when sign-in still
  // refuses them is its own kind of unkind.
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { disabled: true },
  });
  if (row?.disabled) {
    logger.warn("password reset requested for a disabled account", { userId: user.id });
    return;
  }

  // The request carries no locale — this is a background call with no cookie
  // and no session — so the email's language comes from what the user stored.
  const locale = await localeForUser(user.id);
  const org = await getOrganizationName();

  const { subject, html, text } = renderTemplate("reset-password", locale, {
    url,
    // The name is what the greeting uses; an account created without one falls
    // back to the address rather than greeting nobody.
    userName: user.name?.trim() || user.email,
    orgName: orgName(org, locale) ?? "Makhzan",
    expiresInMinutes: Math.round(PASSWORD_RESET_TTL_SECONDS / 60),
  });

  await sendMail({ to: user.email, subject, html, text });
}
