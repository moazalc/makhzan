// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { defaultOptions, printView } from "@/lib/print/config";
import { InvoiceDocument } from "@/modules/invoices/components/invoice-document";

// Two equal instalments of a dollar invoice paid in dinars print the same line
// twice. Rendered on the client (the server renderer does not check keys), so
// React's duplicate-key warning would show here.

const PARTY = {
  code: "C1", name: "Acme", email: null, phone: null, addressLine1: null, addressLine2: null,
  city: null, state: null, postalCode: null, country: null,
};
const PAYMENT = { amount: "3750.00", currency: "LYD" as const, rateType: "BANK" as const, rate: "7.5" };
const INVOICE = {
  ref: "INV-1", number: "INV-0001", vendorRef: null, direction: "SALE" as const, type: "INVOICE" as const,
  status: "PAID", currency: "USD", date: new Date("2026-10-22T00:00:00Z"), dueDate: null,
  discountPct: "0", subtotal: "1000", taxTotal: "0", total: "1000", paidAmount: "1000", note: null,
  lines: [], delivery: null, dinarPayments: [PAYMENT, { ...PAYMENT }],
};

describe("rate lines on the invoice document", () => {
  it("two equal instalments print twice, without a duplicate-key warning", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const dict = await getDictionary("en");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <InvoiceDocument
            invoice={INVOICE}
            org={null}
            customer={PARTY}
            locale="en"
            calendar="gregorian"
            dict={dict}
            print={{ view: printView("invoice", defaultOptions("invoice", { lang: "en" })) }}
          />,
        );
      });
      expect(container.innerHTML.match(/Bank \(مصرف\) 7\.50/g)).toHaveLength(2);
      const keyWarnings = errors.mock.calls.filter((args) => args.join(" ").includes("same key"));
      expect(keyWarnings).toEqual([]);
    } finally {
      act(() => root.unmount());
      container.remove();
      errors.mockRestore();
    }
  });
});
