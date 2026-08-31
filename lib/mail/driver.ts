// ---------------------------------------------------------------------------
// The transport boundary (spec §7.1). Everything above this line composes a
// message; everything below it moves bytes. Two implementations today — smtp.ts
// and log.ts — and the seam exists so an air-gapped install and a dev machine
// can differ by configuration rather than by code.
// ---------------------------------------------------------------------------

export type MailAttachment = {
  filename: string;
  content: Buffer | string;
  contentType?: string;
};

/** A message as the caller composes it. */
export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Phase 6 attaches documents here (§6.5). Nothing uses it yet. */
  attachments?: MailAttachment[];
};

/** A message as a driver receives it — sender resolved from AppSettings. */
export type OutgoingMail = MailMessage & { from: string };

export type MailDriver = {
  readonly name: DriverName;
  /** Throws on failure. `sendMail` is what turns that into a logged `false`. */
  send(message: OutgoingMail): Promise<void>;
};

export type DriverName = "smtp" | "log";
