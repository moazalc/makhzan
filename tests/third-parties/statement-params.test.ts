import { describe, expect, it } from "vitest";
import {
  parseStatementUrl,
  statementQuery,
  statementSearchParams,
} from "@/modules/third-parties/statement-params";

// ---------------------------------------------------------------------------
// The statement's URL contract.
//
// Three readers depend on this — the screen tab, the export loader and the
// print route — and the document's whole claim is that they show the same
// thing. These tests are what keeps that from being a comment.
// ---------------------------------------------------------------------------

describe("parseStatementUrl", () => {
  it("reads a full query string", () => {
    expect(
      parseStatementUrl({
        from: "2026-01-01",
        to: "2026-03-31",
        currency: "USD",
        direction: "PAYABLE",
        settled: "1",
        rates: "1",
        links: "1",
        notes: "1",
      }),
    ).toEqual({
      from: "2026-01-01",
      to: "2026-03-31",
      currency: "USD",
      direction: "PAYABLE",
      hideSettled: true,
      showRates: true,
      showLinks: true,
      showNotes: true,
    });
  });

  it("treats an empty query string as no filters", () => {
    expect(parseStatementUrl({})).toEqual({
      from: "",
      to: "",
      currency: "",
      direction: "",
      hideSettled: false,
      showRates: false,
      showLinks: false,
      showNotes: false,
    });
  });

  it("drops a currency that is not in the enum rather than passing it to Prisma", () => {
    expect(parseStatementUrl({ currency: "XXX" }).currency).toBe("");
    expect(parseStatementUrl({ currency: "'; drop table" }).currency).toBe("");
  });

  it("drops a direction that is not one of the two literals", () => {
    expect(parseStatementUrl({ direction: "BOTH" }).direction).toBe("");
  });

  // Next gives repeated params as arrays; a statement filter takes one value.
  it("ignores a repeated param rather than picking one arbitrarily", () => {
    expect(parseStatementUrl({ currency: ["USD", "EUR"] }).currency).toBe("");
    expect(parseStatementUrl({ from: ["2026-01-01"] }).from).toBe("");
  });

  it("only treats the exact flag value as on", () => {
    expect(parseStatementUrl({ settled: "true" }).hideSettled).toBe(false);
    expect(parseStatementUrl({ rates: "0" }).showRates).toBe(false);
  });
});

/** `yyyy-mm-dd` in the local zone, so the assertion doesn't drift with TZ. */
function localDay(date: Date | null | undefined) {
  if (!date) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

describe("statementQuery", () => {
  it("turns the URL into the service's filters", () => {
    const query = statementQuery("party-1", parseStatementUrl({
      from: "2026-01-01",
      to: "2026-03-31",
      currency: "USD",
      direction: "RECEIVABLE",
      settled: "1",
    }));
    expect(query.partyId).toBe("party-1");
    // Local midnight, not UTC — the business day the user typed is the one in
    // the server's own timezone, which is what the ledger's dates are in.
    expect(localDay(query.from)).toBe("2026-01-01");
    expect(localDay(query.to)).toBe("2026-03-31");
    expect(query.currency).toEqual(["USD"]);
    expect(query.direction).toBe("RECEIVABLE");
    expect(query.hideSettled).toBe(true);
  });

  // An unparseable date is a convenience gone wrong, not an error: the
  // statement reads fine without a bound.
  it("treats an unparseable date as absent", () => {
    expect(statementQuery("p", parseStatementUrl({ from: "not-a-date" })).from).toBeNull();
  });

  it("leaves an absent filter absent rather than sending an empty array", () => {
    const query = statementQuery("p", parseStatementUrl({}));
    expect(query.from).toBeNull();
    expect(query.to).toBeNull();
    expect(query.currency).toBeUndefined();
    expect(query.direction).toBeNull();
  });
});

describe("statementSearchParams", () => {
  // The Print button carries the current view to the print route, which links
  // back to it. A round trip that loses a filter prints the wrong document.
  it("round-trips every filter", () => {
    const raw = {
      from: "2026-01-01",
      to: "2026-03-31",
      currency: "AED",
      direction: "PAYABLE",
      settled: "1",
      rates: "1",
    };
    const url = parseStatementUrl(raw);
    const back = parseStatementUrl(
      Object.fromEntries(statementSearchParams(url).entries()),
    );
    expect(back).toEqual(url);
  });

  it("omits what is unset instead of emitting empty params", () => {
    expect(statementSearchParams(parseStatementUrl({})).toString()).toBe("");
  });
});
