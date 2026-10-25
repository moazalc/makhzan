import { CURRENCY_CODES } from "@/lib/currencies";
import type { CreditDirection, Currency } from "@/lib/generated/prisma/client";
import type { PartyStatementParams } from "./statement";

/**
 * The statement's URL contract, in one place.
 *
 * Three separate readers parse these params — the screen tab, the export
 * loader, and the print route — and the entire promise of the document is that
 * all three show the SAME statement. Three hand-rolled parsers would drift, and
 * drift here means the paper a customer is holding disagrees with the screen
 * that produced it. So the parsing lives here and they all call it.
 *
 * Nothing in this file touches Prisma or the request, so the client toolbar can
 * import the same type it writes.
 */

export type RawStatementParams = Record<string, string | string[] | undefined>;

/**
 * The params as they appear in the URL, echoed back in the shape the toolbar's
 * controls want: strings, with `""` meaning "no filter". Distinct from
 * `PartyStatementParams`, which is what the service takes.
 */
export type StatementUrlParams = {
  from: string;
  to: string;
  currency: Currency | "";
  direction: CreditDirection | "";
  hideSettled: boolean;
  showRates: boolean;
  /**
   * Show the INTERNAL side of each row — which bank account settled it, and
   * whether a document is filed behind it. Presentation, so it never reaches
   * `statementQuery`: it changes what the page draws, never which entries the
   * statement covers.
   */
  showLinks: boolean;
  /** Show each row's note under its description. Presentation, like the two above. */
  showNotes: boolean;
};

export function parseStatementUrl(raw: RawStatementParams): StatementUrlParams {
  return {
    from: str(raw.from),
    to: str(raw.to),
    // Validated against the enum rather than passed through: these reach a
    // Prisma `where`, and an unrecognized value is treated as "no filter"
    // rather than as an error.
    currency: CURRENCY_CODES.includes(str(raw.currency) as never)
      ? (str(raw.currency) as Currency)
      : "",
    direction:
      raw.direction === "RECEIVABLE" || raw.direction === "PAYABLE" ? raw.direction : "",
    hideSettled: raw.settled === "1",
    showRates: raw.rates === "1",
    showLinks: raw.links === "1",
    showNotes: raw.notes === "1",
  };
}

/** The URL params as the service's filter object. */
export function statementQuery(
  partyId: string,
  url: StatementUrlParams,
): PartyStatementParams {
  return {
    partyId,
    // An unparseable date is treated as absent rather than as an error: the
    // range is a convenience on a document that reads fine without one.
    from: parseStatementDate(url.from),
    to: parseStatementDate(url.to),
    currency: url.currency ? [url.currency] : undefined,
    direction: url.direction || null,
    hideSettled: url.hideSettled,
  };
}

/**
 * The inverse of `parseStatementUrl`: back to a query string, omitting anything
 * unset. Used by the Print button to carry the current view to the print route
 * and by that route to link back — a round trip that has to land where it
 * started, filters and all.
 */
export function statementSearchParams(url: StatementUrlParams): URLSearchParams {
  const query = new URLSearchParams();
  if (url.from) query.set("from", url.from);
  if (url.to) query.set("to", url.to);
  if (url.currency) query.set("currency", url.currency);
  if (url.direction) query.set("direction", url.direction);
  if (url.hideSettled) query.set("settled", "1");
  if (url.showRates) query.set("rates", "1");
  if (url.showLinks) query.set("links", "1");
  if (url.showNotes) query.set("notes", "1");
  return query;
}

/** `yyyy-mm-dd` from the URL, or null when absent or unparseable. */
export function parseStatementDate(value: string): Date | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function str(value: RawStatementParams[string]): string {
  return typeof value === "string" ? value : "";
}
