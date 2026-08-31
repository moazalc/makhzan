import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import type { MailDriver, OutgoingMail } from "./driver";

// ---------------------------------------------------------------------------
// SMTP, not Resend/SES (spec §7.1): an air-gapped install has to be able to
// point at whatever relay is on the LAN.
//
// Credentials come from the environment and never from AppSettings — a secret
// in a table an admin UI can read back is a secret you have given away. Only
// mailEnabled / mailFromName / mailFromEmail live in the database.
// ---------------------------------------------------------------------------

export type SmtpEnv = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
};

/** Reads SMTP_* out of the environment. `host` missing means "not configured". */
export function smtpEnv(env: NodeJS.ProcessEnv = process.env): SmtpEnv | null {
  const host = env.SMTP_HOST?.trim();
  if (!host) return null;

  // 465 is implicit TLS; 587 and 25 negotiate with STARTTLS, which nodemailer
  // does on its own when `secure` is false. Defaulting off the port is what an
  // admin expects, and SMTP_SECURE overrides it for the unusual relay.
  const port = Number(env.SMTP_PORT ?? 587);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465;

  return {
    host,
    port: Number.isFinite(port) ? port : 587,
    secure,
    user: env.SMTP_USER?.trim() || undefined,
    pass: env.SMTP_PASS || undefined,
  };
}

let cached: { key: string; transporter: Transporter } | null = null;

/**
 * One transporter per configuration, reused across requests so the connection
 * pool survives. Keyed on the config so a changed env var in dev doesn't leave
 * a stale transporter behind.
 */
function transporter(config: SmtpEnv): Transporter {
  const key = JSON.stringify(config);
  if (cached?.key === key) return cached.transporter;

  const created = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    // A relay that never answers must not hold a request open indefinitely.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });

  cached = { key, transporter: created };
  return created;
}

export function smtpDriver(config: SmtpEnv): MailDriver {
  return {
    name: "smtp",
    async send(message: OutgoingMail): Promise<void> {
      await transporter(config).sendMail({
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments,
      });
    },
  };
}
