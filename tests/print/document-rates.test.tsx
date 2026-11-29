import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { defaultOptions, printView } from "@/lib/print/config";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";

// Decision 11 on paper: one rate, once; an unpaid dollar invoice says nothing.

const PARTY = {
  code: "C1", name: "Acme", email: null, phone: null, addressLine1: null, addressLine2: null,
  city: null, state: null, postalCode: null, country: null,
};
const INVOICE = {
  ref: "INV-1", number: "INV-0001", vendorRef: null, direction: "SALE" as const, type: "INVOICE" as const,
  status: "VALIDATED", currency: "USD", date: new Date("2026-10-22T00:00:00Z"), dueDate: null,
  discountPct: "0", subtotal: "1000", taxTotal: "0", total: "1000", paidAmount: "1000", note: null,
  lines: [], delivery: null,
};

async function render(over: object) {
  const dict = await getDictionary("en");
  return renderToStaticMarkup(
    <InvoiceDocument
      invoice={{ ...INVOICE, ...over }}
      org={null}
      customer={PARTY}
      locale="en"
      calendar="gregorian"
      dict={dict}
      print={{ view: printView("invoice", defaultOptions("invoice", { lang: "en" })) }}
    />,
  );
}

describe("rates on the invoice document", () => {
  it("prints each dinar payment with its rate", async () => {
    const html = await render({
      dinarPayments: [{ amount: "7500.00", currency: "LYD", rateType: "BANK", rate: "7.5" }],
    });
    expect(html).toContain("Bank (مصرف) 7.50");
    expect(html).toContain("Paid");
    expect(html).not.toContain("Cash 7");
  });

  it("prints nothing about dinars when there are none", async () => {
    const html = await render({ dinarPayments: [] });
    expect(html).not.toContain("LYD");
    expect(html).not.toContain("Bank (مصرف)");
  });

  it("a counter receipt prints its rate once", async () => {
    const html = await render({
      priceRateType: "BANK",
      priceRate: "7.5",
      dinarPayments: [{ amount: "7500.00", currency: "LYD", rateType: "BANK", rate: "7.5" }],
    });
    expect(html.match(/Bank \(مصرف\) 7\.50/g)).toHaveLength(1);
  });

});
