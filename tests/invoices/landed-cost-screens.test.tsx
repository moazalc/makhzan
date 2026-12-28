import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// The builder pulls in server actions (prisma); a render test needs none of them.
vi.mock("@/modules/invoices/actions", () => ({
  createLandedCostAction: vi.fn(),
  updateLandedCostAction: vi.fn(),
}));
vi.mock("@/modules/banking/components/category-dialog", () => ({
  CategoryDialog: () => null,
}));

import { I18nProvider } from "@/components/providers/i18n-provider";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { LandedCostBuilder } from "@/modules/invoices/components/landed-cost-builder";
import {
  flattenAdjustments,
  landedCostAdjustmentColumns,
} from "@/modules/invoices/landed-cost-adjustment-columns";

const wrap = (node: ReactNode, locale: "en" | "ar" = "en") =>
  renderToStaticMarkup(
    <I18nProvider
      value={{
        locale,
        dir: locale === "ar" ? "rtl" : "ltr",
        dict: (locale === "ar" ? ar : en) as typeof en,
        calendar: "gregorian", mainCurrency: "USD" as never,
      }}
    >
      {node}
    </I18nProvider>,
  );

const builder = (extra: { received?: boolean }) => (
  <LandedCostBuilder
    heading={{ title: "T" }}
    invoiceId="i1"
    invoiceRef="INV-1"
    mainCurrency="USD"
    invoiceNet="1000"
    perMain={{ USD: "1", LYD: "7.5", AED: null }}
    categories={[]}
    backHref="/x"
    edit={{
      id: "c1",
      containerNo: "",
      note: "",
      date: "2026-12-01",
      lines: [],
    }}
    {...extra}
  />
);

describe("landed cost form after receipt", () => {
  it("shows the date read-only and the info banner when received", () => {
    const html = wrap(builder({ received: true }));
    expect(html).toMatch(/<input[^>]*id="lc-date"[^>]*readOnly=""|<input[^>]*readOnly=""[^>]*id="lc-date"/);
    expect(html).toContain(en.purchases.landedCosts.receivedBanner);
    expect(en.purchases.landedCosts.receivedBanner).toBe(
      "The goods are already received. A change here is split by where the goods are today: on hand goes into the product cost, sold goes to cost of goods sold.",
    );
  });

  it("keeps the date editable and shows no banner before receipt", () => {
    const html = wrap(builder({ received: false }));
    expect(html).not.toMatch(/id="lc-date"[^>]*readOnly/);
    expect(html).not.toContain(en.purchases.landedCosts.receivedBanner);
  });
});

describe("landed cost form in dollars", () => {
  const withLines = (lines: { currency: string; amount: string; perMain: string }[]) => (
    <LandedCostBuilder
      heading={{ title: "T" }}
      invoiceId="i1"
      invoiceRef="INV-1"
      mainCurrency="USD"
      invoiceNet="1000"
      perMain={{ USD: "1", LYD: "7.5", AED: null }}
      categories={[]}
      backHref="/x"
      edit={{
        id: "c1",
        containerNo: "",
        note: "",
        date: "2026-12-01",
        lines: lines.map((l) => ({ label: "Cost", categoryId: "", ...l })),
      }}
    />
  );

  it("divides a dinar cost by its rate and totals in dollars", () => {
    const html = wrap(
      withLines([
        { currency: "USD", amount: "50", perMain: "1" },
        { currency: "LYD", amount: "1500", perMain: "7.5" },
      ]),
    );
    expect(html).toContain("USD 200.00"); // the customs row
    expect(html).toContain("USD 250.00"); // the total
    expect(html).toContain("×1.2500");
    expect(html).not.toMatch(/LYD [\d,.]/);
  });

  it("offers a rate box only on a row that needs one", () => {
    expect(wrap(withLines([{ currency: "USD", amount: "50", perMain: "1" }]))).not.toContain("1 USD =");
    expect(wrap(withLines([{ currency: "LYD", amount: "50", perMain: "" }]))).toContain("1 USD =");
  });
});

describe("landed cost adjustments table", () => {
  const adjustments = [
    {
      id: "a1",
      kind: "EDIT" as const,
      date: new Date("2026-12-05T00:00:00Z"),
      deltaMain: "100.00",
      lines: [
        {
          productId: "p1",
          productName: "Brake pad",
          receivedQty: "10.000",
          onHandQty: "4.000",
          stockMain: "40.00",
          cogsMain: "60.00",
        },
      ],
    },
  ];

  it("lists product, received, on hand, to stock and to cost of goods sold", () => {
    const rows = flattenAdjustments(adjustments);
    expect(rows).toHaveLength(1);
    const cols = landedCostAdjustmentColumns("USD");
    const ctx = { locale: "en", calendar: "gregorian", mainCurrency: "USD" } as never;
    const text = cols.map((c) => renderToStaticMarkup(<>{c.cell(rows[0], ctx)}</>)).join("|");
    expect(text).toContain("Brake pad");
    expect(text).toContain("10");
    expect(text).toContain("4");
    expect(text).toContain("40.00");
    expect(text).toContain("60.00");
    const t = en.purchases.landedCosts.adjCols;
    expect(cols.map((c) => c.header.en)).toEqual(
      expect.arrayContaining([t.product, t.received, t.onHand, t.toStock, t.toCogs]),
    );
  });
});

describe("dictionaries", () => {
  it("drop the lock strings and carry the no-USD error in both languages", () => {
    for (const d of [en, ar]) {
      const lc = d.purchases.landedCosts as Record<string, unknown>;
      expect(lc.locked).toBeUndefined();
      expect(lc.lockedShort).toBeUndefined();
      expect(lc.lockedNone).toBeUndefined();
      const errs = d.invoices.errors as Record<string, string>;
      expect(errs.LANDED_COST_LOCKED).toBeUndefined();
      expect(errs.LANDED_COST_NO_USD).toBeTruthy();
    }
    expect((en.invoices.errors as Record<string, string>).LANDED_COST_NO_USD).toBe(
      "An exchange rate is needed for this cost and the invoice before it can be added after the goods arrived.",
    );
  });
});
