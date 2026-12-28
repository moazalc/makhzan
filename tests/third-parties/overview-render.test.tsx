import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  ContactCard,
  UnpaidCard,
  telHref,
  whatsappHref,
} from "@/modules/third-parties/components/party-overview";
import { PeriodStrip } from "@/modules/third-parties/components/party-statement";
import { statementColumns } from "@/modules/third-parties/statement-columns";
import { formatMoney } from "@/lib/format";
import { lineKind } from "@/modules/third-parties/line-kind";
import { presetRange } from "@/modules/third-parties/components/statement-toolbar";
import type { StatementBlock, StatementLine } from "@/modules/third-parties/statement";

// ---------------------------------------------------------------------------
// The party page and statement as MARKUP (2026-09-22 redesign). Pure props, no
// database. What is pinned:
//
//   1. The private note is MARKED, not just labelled — it is what must not be
//      read out to the customer.
//   2. Contact details are actionable: a phone is a tel: link, a mobile has a
//      WhatsApp link, and empty fields are left out rather than dashed.
//   3. The statement names its money columns for the side — "Charges" is the
//      debit on what a party owes us and the CREDIT on what we owe them — and
//      tells the period's story as opening + charges − payments = closing.
//   4. A row's badge tells an invoice from a credit note from a payment.
// ---------------------------------------------------------------------------

const dec = (v: string) => new Prisma.Decimal(v);

const record = {
  kind: "COMPANY" as const,
  code: "C0012",
  currency: "LYD",
  email: null,
  phone: null,
  mobile: "+218 91-555 1234",
  website: null,
  addressLine1: "Omar Mukhtar St",
  addressLine2: null,
  city: "Tripoli",
  state: null,
  postalCode: null,
  country: null,
  notePublic: null,
  notePrivate: "Call Omar, not Ahmed.",
};

describe("ContactCard", () => {
  it("links the mobile for calling and WhatsApp, and marks the private note", async () => {
    const t = (await getDictionary("en")).thirdParties;
    const html = renderToStaticMarkup(<ContactCard record={record} locale="en" t={t} />);

    expect(html).toContain('href="tel:+218915551234"');
    expect(html).toContain('href="https://wa.me/218915551234"');
    expect(html).toContain("Omar Mukhtar St");
    expect(html).toContain("Private — not for the customer");
    // No email on file: no email line, not an empty one.
    expect(html).not.toContain("mailto:");
  });

  it("builds dialable hrefs from however the number was typed", () => {
    expect(telHref("091-555 1234")).toBe("tel:0915551234");
    expect(whatsappHref("+218 (91) 555-1234")).toBe("https://wa.me/218915551234");
  });
});

describe("UnpaidCard", () => {
  it("says how late each invoice is, and only reads late after the grace period", async () => {
    const t = (await getDictionary("en")).thirdParties.overview;
    const now = new Date("2026-09-22T10:00:00.000Z");
    const day = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
    const row = (id: string, dueDate: string | null) => ({
      id,
      ref: id,
      label: id,
      currency: "LYD" as const,
      date: day(40),
      dueDate,
      total: "100",
      paid: "0",
      remaining: "100",
      remainingMain: "20",
    });
    const html = renderToStaticMarkup(
      <UnpaidCard
        title="Unpaid"
        rows={[row("INV-1", day(42)), row("INV-2", day(2)), row("INV-3", null)]}
        hrefFor={(id) => `/invoices/${id}`}
        viewAllHref="/x"
        graceDays={5}
        now={now}
        ctx={{ locale: "en", mainCurrency: "USD", perMain: { LYD: "5" } }}
        calendar="gregorian"
        t={t}
      />,
    );
    expect(html).toContain("42 days late");
    expect(html).toContain("due today"); // 2 days past due, inside the 5-day grace
    expect(html).toContain("no due date");
  });
});

const line = (over: Partial<StatementLine>): StatementLine => ({
  id: Math.random().toString(36).slice(2),
  valueDate: new Date("2026-09-10T10:00:00.000Z"),
  direction: "RECEIVABLE",
  ref: null,
  href: null,
  type: "ACCRUED",
  sourceType: null,
  note: null,
  description: null,
  debit: null,
  credit: null,
  balance: dec("0"),
  perMain: dec("1"),
  amountMain: dec("0"),
  settledVia: null,
  documentCount: 0,
  ...over,
});

describe("lineKind", () => {
  it("tells an invoice, a credit note and a payment apart", () => {
    const settled = { accountId: "a", accountName: "Till", accountNameEn: null, ref: "RV-1" };
    expect(lineKind(line({ sourceType: "INVOICE", debit: dec("5") }), "RECEIVABLE")).toBe("invoice");
    expect(lineKind(line({ sourceType: "INVOICE", credit: dec("5") }), "RECEIVABLE")).toBe("creditNote");
    // On what WE owe, the charge is the credit column.
    expect(lineKind(line({ sourceType: "INVOICE", credit: dec("5") }), "PAYABLE")).toBe("invoice");
    expect(
      lineKind(line({ sourceType: "INVOICE", credit: dec("5"), settledVia: settled }), "RECEIVABLE"),
    ).toBe("payment");
    expect(lineKind(line({ type: "OPENING" }), "RECEIVABLE")).toBe("opening");
  });
});

describe("statement columns and period strip", () => {
  const block = (direction: "RECEIVABLE" | "PAYABLE"): StatementBlock => {
    const receivable = direction === "RECEIVABLE";
    return {
      currency: "LYD",
      direction,
      opening: dec("1000"),
      closing: dec("1400"),
      // Charges 600, payments 200 — which column each lands in flips by side.
      totalDebit: dec(receivable ? "600" : "200"),
      totalCredit: dec(receivable ? "200" : "600"),
      lines: [],
    };
  };

  it("names the money columns for the side", () => {
    const headers = (direction: "RECEIVABLE" | "PAYABLE") =>
      statementColumns({ currency: "LYD", direction, mainCurrency: "USD", showRates: false }).map(
        (c) => c.header.en,
      );
    // On what they owe us, a debit is a charge; on what we owe them, a payment.
    expect(headers("RECEIVABLE").slice(-3)).toEqual(["Charges", "Payments & credits", "Balance"]);
    expect(headers("PAYABLE").slice(-3)).toEqual(["Payments & credits", "Charges", "Balance"]);
  });

  it("states opening + charges − payments = closing, whichever side", async () => {
    const t = (await getDictionary("en")).thirdParties.statement;
    const money = (v: string) => formatMoney(v, "LYD", "en");
    for (const direction of ["RECEIVABLE", "PAYABLE"] as const) {
      const text = renderToStaticMarkup(
        <PeriodStrip block={block(direction)} showOpening locale="en" t={t} />,
      ).replace(/<[^>]+>/g, "|");
      expect(text).toContain(`+ Charges||${money("600")}`);
      expect(text).toContain(`− Payments &amp; credits||${money("200")}`);
      expect(text).toContain(`= Closing|||${money("1400")}`);
    }
  });

  it("reads plain debit and credit on a one-table block, and names the closing side", async () => {
    const t = (await getDictionary("en")).thirdParties.statement;
    const money = (v: string) => formatMoney(v, "LYD", "en");
    const net = { ...block("RECEIVABLE"), direction: "NET" as const, closing: dec("-1400") };
    const text = renderToStaticMarkup(
      <PeriodStrip block={net} showOpening locale="en" t={t} />,
    ).replace(/<[^>]+>/g, "|");
    expect(text).toContain(`+ Debit||${money("600")}`);
    expect(text).toContain(`− Credit||${money("200")}`);
    expect(text).toContain(`${money("1400")}|you owe`);
  });
});

describe("presetRange", () => {
  it("covers whole months, and 'last month' ends on its last day", () => {
    const today = new Date(2026, 2, 31); // 31 March 2026, local
    expect(presetRange("lastMonth", today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetRange("threeMonths", today)).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(presetRange("thisYear", today)).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(presetRange("all", today)).toEqual({ from: "", to: "" });
  });
});
