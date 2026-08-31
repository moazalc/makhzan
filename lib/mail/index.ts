import { logger } from "@/lib/logger";
import { getSettings } from "@/modules/settings/service";
import type { DriverName, MailDriver, MailMessage } from "./driver";
import { logDriver } from "./log";
import { smtpDriver, smtpEnv } from "./smtp";

export type { MailMessage, MailAttachment } from "./driver";
export { renderTemplate } from "./render";

// ---------------------------------------------------------------------------
// The one entry point (spec §7.1). Composes the From header from AppSettings,
// picks a driver, and — critically — never throws.
//
// Callers are auth endpoints and, later, background jobs. Neither can do
// anything useful with a transport failure, and for password reset a throw
// would be worse than useless: Better Auth answers "if this email exists, check
// your inbox" for BOTH a known and an unknown address, and an exception that
// only happens for real users turns that into an account-enumeration oracle.
// ---------------------------------------------------------------------------

export type DriverConfig = {
  enabled: boolean;
  fromEmail: string | null;
  smtpHost: string | undefined;
  production: boolean;
};

/**
 * Which driver a given configuration deserves. Pure, and exported, because the
 * fallback rules are the part worth testing directly — the alternative is a test
 * that has to open a socket to prove it didn't.
 */
export function resolveDriverName(config: DriverConfig): DriverName {
  if (!config.enabled) return "log";
  if (!config.fromEmail) return "log";
  if (!config.smtpHost) return "log";
  return "smtp";
}

function driverFor(config: DriverConfig): MailDriver {
  if (resolveDriverName(config) === "smtp") {
    const env = smtpEnv();
    if (env) return smtpDriver(env);
  }
  return logDriver(config.production);
}

/** RFC 5322 `Name <address>`, quoting the display name if it needs it. */
function fromHeader(name: string | null, email: string): string {
  if (!name?.trim()) return email;
  const escaped = name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}" <${email}>`;
}

/**
 * Send a message. Resolves to whether it actually reached a transport — `false`
 * covers both "mail is switched off" and "the relay refused it", because no
 * caller should branch on the difference.
 */
export async function sendMail(message: MailMessage): Promise<boolean> {
  const settings = await getSettings();
  const config: DriverConfig = {
    enabled: settings.mailEnabled,
    fromEmail: settings.mailFromEmail,
    smtpHost: smtpEnv()?.host,
    production: process.env.NODE_ENV === "production",
  };

  const driver = driverFor(config);
  const from = fromHeader(settings.mailFromName, config.fromEmail ?? "no-reply@localhost");

  try {
    await driver.send({ ...message, from });
    return driver.name === "smtp";
  } catch (error) {
    // Envelope only. The body carries the reset token.
    logger.error("mail send failed", {
      driver: driver.name,
      to: message.to,
      subject: message.subject,
      error,
    });
    return false;
  }
}
