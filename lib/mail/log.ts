import { logger } from "@/lib/logger";
import type { MailDriver, OutgoingMail } from "./driver";

// ---------------------------------------------------------------------------
// The driver that sends nothing (spec §7.1). Used in development, in the test
// suite, and whenever mail is switched off or half-configured — so a missing
// SMTP_HOST degrades the app instead of crashing a request.
//
// Outside production it prints the whole message, which is deliberately how a
// developer gets a reset link without standing up a mail server.
//
// In production it prints the envelope and NOT the body. lib/logger.ts redacts
// on the key `token`, and a reset URL hides its token inside a string keyed
// `text` — so the redactor cannot save us here and the driver has to. Logs get
// shipped, tailed and pasted into chat; a reset link in one is a live account
// takeover for anybody who can read it.
// ---------------------------------------------------------------------------

export function logDriver(production: boolean): MailDriver {
  return {
    name: "log",
    async send(message: OutgoingMail): Promise<void> {
      const envelope = {
        driver: "log",
        from: message.from,
        to: message.to,
        subject: message.subject,
      };

      if (production) {
        logger.warn("mail not configured — message dropped", envelope);
        return;
      }

      logger.info("mail (log driver — nothing was sent)", {
        ...envelope,
        text: message.text,
      });
    },
  };
}
