import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentHeader } from "@/components/document/document-header";
import { PartyBlock } from "@/components/document/document-sheet";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";
import { StockDocument } from "@/modules/invoices/components/stock-document";
import { StatementDocument } from "@/modules/third-parties/components/statement-document";
import { OrderDocument } from "@/modules/invoices/components/order-document";
import { VoucherDocument } from "@/modules/banking/components/voucher-document";
import { PayslipDocument } from "@/modules/banking/components/payslip-document";
import {
  CountSheetDocument,
  ReorderReportDocument,
} from "@/modules/warehouses/components/stock-report-document";
import { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// The paper layer, as MARKUP. Everything else about the print layer is a query
// (tests/documents/printables.test.ts); this file is the regression net for the
// two defects the 2026-08-18 redesign fixed, both of which are invisible to a
// service test and expensive to re-find by eye:
//
//   1. **Bidi isolation.** A product called "بروالتي امامي رام 1500 2013-2018"
//      mixes scripts. Printed inside a cell that inherits the page's direction,
//      the Latin runs reorder and the part number on the paper is WRONG. Every
//      user-typed string therefore renders inside <bdi>. This is the assertion
//      that stops the next document from quietly dropping it.
//   2. **One paper stylesheet.** Documents compose `.doc-table` / `.doc-label`
//      / `.doc-code` from app/globals.css instead of picking cell padding and
//      font sizes per file, which is how the eight of them drifted apart the
//      first time.
//
// No database: these components are pure functions of their props.
// ---------------------------------------------------------------------------

const ORG = {
  name: "7BRO for Auto Parts",
  nameAr: "شركة سبعة برو لقطع الغيار",
  legalName: "7BRO LLC",
  taxId: "TX-99",
  email: "sales@7bro.ly",
  phone: "+218 91 000 0000",
  website: null,
  addressLine1: "Tripoli Road 12",
  addressLine2: null,
  city: "Benghazi",
  state: null,
  postalCode: null,
  country: "LY",
  logoPath: "org/logo.png",
  stampPath: null,
};

/** A description that is wrong on paper unless it is isolated. */
const MIXED = "بروالتي امامي كروم دودج رام 1500 2013-2018";

/** Part-number fields every printed product line carries; empty here. */
const NO_MARKINGS = {
  alternativeNumber: null,
  oemNumber: null,
  manufacturer: null,
  manufacturerEn: null,
};

function anInvoice() {
  return {
    ref: "INV-1",
    number: "INV-0001",
    vendorRef: null,
    direction: "SALE" as const,
    type: "INVOICE" as const,
    status: "VALIDATED",
    currency: "LYD",
    date: new Date("2026-08-18T00:00:00Z"),
    dueDate: null,
    discountPct: "0",
    subtotal: "100",
    taxTotal: "0",
    total: "100",
    paidAmount: "0",
    note: `ملاحظة: الشاسيه VIN-4455`,
    delivery: null,
    lines: [
      {
        id: "l1",
        description: MIXED,
        quantity: "2",
        unitPrice: "50",
        discountPct: "0",
        taxRate: "0",
        lineSubtotal: "100",
        lineTotal: "100",
      },
    ],
  };
}

const CUSTOMER = {
  code: "C0001",
  name: "مؤسسة النور 2000",
  email: null,
  phone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
};

describe("the letterhead", () => {
  it("prints the Arabic company name to an Arabic reader, isolated", () => {
    const html = renderToStaticMarkup(
      <DocumentHeader org={ORG} title="فاتورة" taxIdLabel="الرقم الضريبي" locale="ar" />,
    );
    expect(html).toContain("<bdi>شركة سبعة برو لقطع الغيار</bdi>");
    expect(html).not.toContain("7BRO for Auto Parts");
  });

  it("prints the default name to an English reader", () => {
    const html = renderToStaticMarkup(
      <DocumentHeader org={ORG} title="INVOICE" taxIdLabel="Tax ID" locale="en" />,
    );
    expect(html).toContain("<bdi>7BRO for Auto Parts</bdi>");
  });

  it("centres the logo against the identity block", () => {
    // The reported bug: with only a name filled in, `items-start` stranded that
    // single line at the top of a 16mm logo. If this class ever goes back to
    // items-start, the letterhead breaks again for every thin company profile.
    const html = renderToStaticMarkup(
      <DocumentHeader org={{ name: "Only a name", logoPath: "org/logo.png" }} title="X" taxIdLabel="Tax" />,
    );
    expect(html).toContain("flex items-center gap-4");
  });

  it("isolates the address and the tax id too", () => {
    const html = renderToStaticMarkup(
      <DocumentHeader org={ORG} title="X" taxIdLabel="Tax ID" locale="en" />,
    );
    expect(html).toContain("<bdi>Tripoli Road 12</bdi>");
    expect(html).toContain("<bdi>TX-99</bdi>");
  });

  it("renders nothing but a dash when there is no organization yet", () => {
    const html = renderToStaticMarkup(
      <DocumentHeader org={null} title="X" taxIdLabel="Tax ID" locale="en" />,
    );
    expect(html).toContain("<bdi>—</bdi>");
  });
});

describe("a printed party block", () => {
  it("isolates the party's name", () => {
    const html = renderToStaticMarkup(
      <PartyBlock label="BILL TO" name="مؤسسة النور 2000" code="C0001" party={null} />,
    );
    expect(html).toContain("<bdi>مؤسسة النور 2000</bdi>");
    expect(html).toContain("doc-label");
    expect(html).toContain("doc-code");
  });
});

describe("the invoice on paper", () => {
  it("isolates every line description and the note", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <InvoiceDocument
        invoice={anInvoice()}
        org={ORG}
        customer={CUSTOMER}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
    expect(html).toContain("<bdi>ملاحظة: الشاسيه VIN-4455</bdi>");
  });

  it("wears the shared paper stylesheet rather than per-cell utilities", async () => {
    const dict = await getDictionary("en");
    const html = renderToStaticMarkup(
      <InvoiceDocument
        invoice={anInvoice()}
        org={ORG}
        customer={CUSTOMER}
        locale="en"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain('class="doc-table"');
    // Numeric columns are a class, not a repeated trio of utilities, so they
    // cannot drift column by column.
    expect(html).toContain('class="num"');
    // The old per-cell spelling is gone for good.
    expect(html).not.toContain("border-collapse");
    expect(html).not.toContain("tracking-wider");
  });

  it("stamps a draft so it can never read as a real invoice", async () => {
    const dict = await getDictionary("en");
    const invoice = { ...anInvoice(), status: "DRAFT" };
    const html = renderToStaticMarkup(
      <InvoiceDocument invoice={invoice} org={ORG} customer={CUSTOMER} locale="en"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain("doc-stamp");
  });
});

// --- The rest of the fleet ---------------------------------------------------
// Smoke renders. Every document was rewritten onto the paper stylesheet in one
// pass, and the failure mode of that kind of edit is a document that throws (or
// silently loses its lines) on a page nobody opens until a customer is waiting
// at the counter. These render the component and assert the two things the
// rewrite is about: the shared table class, and isolation of user text.

const dec = (v: string) => new Prisma.Decimal(v);

describe("the delivery note", () => {
  const doc = {
    kind: "DELIVERY" as const,
    ref: "DN0001",
    date: new Date("2026-08-18T00:00:00Z"),
    note: null,
    sourceRef: "INV-0001",
    party: CUSTOMER,
    lines: [
      {
        id: "l1",
        productId: "p1",
        productRef: "P0015",
        description: MIXED,
        warehouseId: "w1",
        warehouse: "المخزن الرئيسي",
        quantity: "3",
        ...NO_MARKINGS,
      },
      {
        id: "l2",
        productId: "p2",
        productRef: "P0016",
        description: "Brake pad set",
        warehouseId: "w1",
        warehouse: "المخزن الرئيسي",
        quantity: "2",
        ...NO_MARKINGS,
      },
    ],
  };

  it("isolates descriptions and warehouse names, and totals the quantity", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <StockDocument doc={doc} org={ORG} locale="ar" calendar="gregorian" dict={dict} />,
    );
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
    expect(html).toContain("<bdi>المخزن الرئيسي</bdi>");
    expect(html).toContain('class="doc-table"');
    // The quantity total, and it is inside the body — a <tfoot> would repeat it
    // on every page of a multi-page note and state something untrue.
    expect(html).toContain("doc-total-row");
    expect(html).not.toContain("<tfoot");
    expect(html).toContain(">5<");
  });
});

describe("the statement of account", () => {
  const statement = {
    from: null,
    to: new Date("2026-08-18T00:00:00Z"),
    currencies: ["LYD" as const],
    blocks: [
      {
        currency: "LYD" as const,
        direction: "RECEIVABLE" as const,
        opening: dec("0"),
        closing: dec("250"),
        totalDebit: dec("250"),
        totalCredit: dec("0"),
        lines: [
          {
            id: "e1",
            valueDate: new Date("2026-08-01T00:00:00Z"),
            ref: "INV-0001",
            href: null,
            type: "ACCRUED" as const,
            sourceType: "INVOICE",
            description: MIXED,
            debit: dec("250"),
            credit: null,
            balance: dec("250"),
            perMain: dec("5"),
            amountMain: dec("50"),
            settledVia: null,
            documentCount: 0,
            direction: "RECEIVABLE" as const,
            note: null,
          },
        ],
      },
    ],
    summary: {
      mainCurrency: "USD" as const,
      asOf: new Date("2026-08-18T00:00:00Z"),
      receivable: [{ currency: "LYD" as const, balance: dec("250"), rate: dec("5"), main: dec("50") }],
      payable: [],
      receivableMain: dec("50"),
      payableMain: dec("0"),
      missingRates: [],
    },
  };

  const party = {
    code: "C0001",
    displayName: null,
    name: "مؤسسة النور 2000",
    legalName: null,
    taxId: null,
    email: null,
    phone: null,
    website: null,
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
  };

  it("renders its blocks on the shared table, with the closing balance in the body", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <StatementDocument statement={statement} party={party} org={ORG} locale="ar" calendar="gregorian" dict={dict} />,
    );
    expect(html).toContain('class="doc-table text-[9pt]"');
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
    expect(html).toContain("<bdi>مؤسسة النور 2000</bdi>");
    expect(html).toContain("doc-total-row");
  });
});

describe("the remaining five", () => {
  // These were all rewritten onto the paper stylesheet in one pass, and two of
  // them (the count sheet and the reorder report) share a file whose two tables
  // were replaced in a single edit. A lost `<tbody>` or a thrown render on a
  // page nobody opens until a customer is at the counter is exactly what these
  // catch.
  const org = ORG;

  it("renders the purchase order", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <OrderDocument
        doc={{
          ref: "PO0001",
          status: "CONFIRMED",
          currency: "LYD",
          date: new Date("2026-08-18T00:00:00Z"),
          note: null,
          discountPct: "0",
          party: CUSTOMER as never,
          lines: [
            {
              id: "l1",
              productRef: "P0015",
              description: MIXED,
              quantity: "2",
              unitPrice: "50",
              discountPct: "0",
              taxRate: "0",
              lineTotal: "100",
              ...NO_MARKINGS,
            },
          ],
          grossBeforeDiscount: "100",
          subtotal: "100",
          taxTotal: "0",
          total: "100",
        }}
        org={org}
        isPurchase
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain('class="doc-table"');
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
  });

  it("renders the cash voucher", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <VoucherDocument
        voucher={{
          id: "t1",
          ref: "RV-2026-0001",
          externalRef: null,
          direction: "IN",
          type: "INVOICE_PAYMENT_IN",
          amount: "250",
          currency: "LYD",
          valueDate: new Date("2026-08-18T00:00:00Z"),
          description: "دفعة على فاتورة INV-0001",
          account: { ref: "A0001", name: "الصندوق الرئيسي" },
          counterparty: { code: "C0001", name: "مؤسسة النور 2000" },
          main: null,
          settles: [{ id: "s1", kind: "INVOICE", ref: "INV-0001", amount: "250" }],
        }}
        org={org}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain("<bdi>مؤسسة النور 2000</bdi>");
    // The amount in words is the anti-tampering field, and lib/number-to-words
    // being correct is worth nothing if the voucher never calls it.
    expect(html).toContain("مئتان وخمسون ديناراً فقط");
    expect(html).toContain("<bdi>دفعة على فاتورة INV-0001</bdi>");
    // Allocations are DATA, not a form field, so they stay on the shared table
    // even though the rest of the sheet left the shared layout behind.
    expect(html).toContain("doc-table");
    // The pad: the amount in words sits on a labelled rule, which is the field
    // the whole anti-tampering convention is built around.
    expect(html).toContain('class="voucher-pad voucher-pad-ar flex');
    expect(html).toContain("مبلغاً وقدره");
    expect(html).toContain("المبلغ رقماً");
  });

  // The line this replaced was `≈ LYD 31,950.00 بسعر 9` — four unlabelled facts
  // in the smallest type on the sheet. It now reads as a sentence.
  it("states the base equivalent as a sentence, not a glyph", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <VoucherDocument
        voucher={{
          id: "t2",
          ref: "RV-2026-0042",
          externalRef: null,
          direction: "IN",
          type: "INVOICE_PAYMENT_IN",
          amount: "3550",
          currency: "USD",
          valueDate: new Date("2026-08-18T00:00:00Z"),
          description: null,
          account: { ref: "A0002", name: "حساب الدولار" },
          counterparty: { code: "C0001", name: "مؤسسة النور 2000" },
          main: { amount: "3550", rateType: null, currency: "USD", rate: "1 USD = 9 LYD" },
          settles: [],
        }}
        org={org}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain("بسعر صرف معتمد");
    expect(html).not.toContain("≈");
    expect(html).toContain("ثلاثة آلاف وخمسمائة وخمسون دولاراً فقط");
  });

  it("sets the English voucher on the same form, but not in naskh", async () => {
    const dict = await getDictionary("en");
    const html = renderToStaticMarkup(
      <VoucherDocument
        voucher={{
          id: "t3",
          ref: "PV-2026-0007",
          externalRef: null,
          direction: "OUT",
          type: "EXPENSE",
          amount: "480.25",
          currency: "LYD",
          valueDate: new Date("2026-08-18T00:00:00Z"),
          description: "Customs clearance",
          account: { ref: "A0001", name: "Main cash box" },
          counterparty: null,
          main: null,
          settles: [],
        }}
        org={org}
        locale="en"
        calendar="gregorian"
        dict={dict}
      />,
    );
    // Asserted on the CLASS, not on the string: `.voucher-pad-ar` is always
    // present in the emitted stylesheet, so a bare toContain proves nothing
    // about which face this sheet is actually wearing.
    expect(html).toContain('class="voucher-pad flex');
    // Naskh has a poor Latin cut; an English pad stays on Plex (owner's call).
    expect(html).toContain("The sum of");
    expect(html).toContain("Four hundred eighty dinars and twenty-five piastres only");
    // A voucher with no counterparty is normal (a bank fee, a correction) and
    // must still print the field rather than collapsing it.
    expect(html).toContain("Paid to");
  });

  it("renders the payslip", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <PayslipDocument
        doc={{
          ref: "PS0001",
          period: "2026-08",
          currency: "LYD",
          status: "PAID",
          employee: { ref: "E0001", name: "أحمد علي", nameEn: "Ahmed Ali" },
          grossSalary: "1000",
          advanceDeducted: "200",
          paidAmount: "800",
          netPayable: "800",
          advanceOutstanding: "300",
          note: null,
          payments: [
            { id: "p1", date: new Date("2026-08-18T00:00:00Z"), amount: "800", account: "الصندوق" },
          ],
        }}
        org={org}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain("<bdi>أحمد علي</bdi>");
    expect(html).toContain("<bdi>الصندوق</bdi>");
  });

  it("renders the count sheet, unbanded and with a blank column", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <CountSheetDocument
        doc={{
          warehouse: { ref: "W0001", name: "المخزن الرئيسي" },
          generatedAt: new Date("2026-08-18T00:00:00Z"),
          rows: [{ id: "r1", ref: "P0015", label: MIXED, unit: "قطعة", onHand: "4", ...NO_MARKINGS }],
        }}
        org={org}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    // Banding is OFF here: the blank column is written in with a pen.
    expect(html).toContain("doc-table doc-table-plain");
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
    expect(html).toContain("<bdi>المخزن الرئيسي</bdi>");
  });

  it("renders the reorder report", async () => {
    const dict = await getDictionary("ar");
    const html = renderToStaticMarkup(
      <ReorderReportDocument
        doc={{
          generatedAt: new Date("2026-08-18T00:00:00Z"),
          rows: [
            { id: "r1", ref: "P0015", label: MIXED, minStock: "5", onHand: "0", shortfall: "5", ...NO_MARKINGS },
          ],
        }}
        org={org}
        locale="ar"
        calendar="gregorian"
        dict={dict}
      />,
    );
    expect(html).toContain('class="doc-table mt-4"');
    expect(html).toContain(`<bdi>${MIXED}</bdi>`);
  });
});
