import type { Locale } from "@/lib/i18n/config";

// ---------------------------------------------------------------------------
// The HTML shell every template renders into (spec §7.1).
//
// Email CSS is not web CSS: clients strip <style> and <link>, Outlook's engine
// is Word's, and flex/grid are not reliably supported. So: one nested table,
// inline styles only, boring colours. Nothing here should get cleverer.
//
// Templates hand this module STRUCTURED blocks rather than markup strings, for
// the same reason lib/logger.ts redacts on the way out instead of at each call
// site: escaping that every template has to remember is escaping one template
// will forget. Building both parts from the same blocks also means the HTML and
// the plain-text alternative cannot drift apart.
// ---------------------------------------------------------------------------

export type MailBlock =
  /** A paragraph. */
  | { kind: "text"; value: string }
  /** The call to action. Rendered as a table-cell "button" — no <button>, no <a> styling tricks. */
  | { kind: "button"; label: string; url: string }
  /** The same URL again, as copyable text: plenty of clients suppress the button. */
  | { kind: "url"; value: string }
  /** Small print — expiry, "ignore this if it wasn't you". */
  | { kind: "note"; value: string };

/** HTML-escape a value that came from a human or the database. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Arial, 'Helvetica Neue', sans-serif";

export function shell(
  locale: Locale,
  content: { title: string; blocks: MailBlock[]; footer: string },
): { html: string; text: string } {
  const rtl = locale === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const align = rtl ? "right" : "left";

  const body = content.blocks.map((block) => renderBlock(block, align)).join("\n");

  const html = `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(content.title)}</title></head>
<body dir="${dir}" style="margin:0;padding:0;background-color:#f4f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f5f7;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border-radius:8px;border:1px solid #e4e4e7;">
<tr><td style="padding:32px;font-family:${FONT};color:#18181b;text-align:${align};direction:${dir};">
<h1 style="margin:0 0 20px;font-size:20px;font-weight:600;line-height:1.4;color:#18181b;">${escapeHtml(content.title)}</h1>
${body}
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:16px 32px;font-family:${FONT};font-size:12px;line-height:1.6;color:#71717a;text-align:${align};direction:${dir};">${escapeHtml(content.footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    content.title,
    "",
    ...content.blocks.flatMap(textBlock),
    "",
    content.footer,
  ].join("\n");

  return { html, text };
}

function renderBlock(block: MailBlock, align: string): string {
  switch (block.kind) {
    case "text":
      return `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#3f3f46;">${escapeHtml(block.value)}</p>`;
    case "button":
      // A table wrapping the anchor, not a styled <div>: Outlook ignores padding
      // on an inline element, which would collapse the button to bare text.
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr><td align="${align}" bgcolor="#18181b" style="border-radius:6px;"><a href="${escapeHtml(block.url)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(block.label)}</a></td></tr></table>`;
    case "url":
      // `dir="ltr"` on the URL itself: a bare link inside an RTL paragraph gets
      // reordered by the bidi algorithm and renders unreadably.
      return `<p dir="ltr" style="margin:0 0 16px;font-size:13px;line-height:1.6;word-break:break-all;text-align:left;color:#3f3f46;"><a href="${escapeHtml(block.value)}" style="color:#3f3f46;">${escapeHtml(block.value)}</a></p>`;
    case "note":
      return `<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#71717a;">${escapeHtml(block.value)}</p>`;
  }
}

function textBlock(block: MailBlock): string[] {
  switch (block.kind) {
    case "text":
    case "note":
      return [block.value, ""];
    case "url":
      return [block.value, ""];
    // The label is the button's only content; in plain text the URL beside it
    // carries the action, so repeating it here would just read as a stray word.
    case "button":
      return [];
  }
}
