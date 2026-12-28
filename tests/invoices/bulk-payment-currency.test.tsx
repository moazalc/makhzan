// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// The "Total to pay" footer of the pay-vendor / receive-payment screen.
//
// It formatted in the ALLOCATED invoices' currency and fell back to LYD, so a
// vendor whose bills are all USD read "LYD 0.00" until an amount was typed.
// With one currency on screen, that currency is the only honest label.
// ---------------------------------------------------------------------------

// The form navigates itself after a save, so it reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
}));

vi.mock("@/modules/invoices/actions", () => ({
  loadOpenInvoicesAction: async () => [
    {
      id: "inv-1",
      ref: "PB0001",
      label: "VENDOR-1",
      currency: "USD",
      date: "2026-08-23T00:00:00.000Z",
      dueDate: null,
      total: "100.00",
      paid: "0.00",
      remaining: "100.00",
    },
  ],
  registerBulkPaymentAction: async () => ({}),
}));

const { BulkPaymentForm } = await import("@/modules/invoices/components/bulk-payment-form");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("BulkPaymentForm total", () => {
  it("is labelled in the vendor's currency before anything is allocated", async () => {
    const dict = await getDictionary("en");
    await act(async () => {
      root.render(
        <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
          <BulkPaymentForm
            direction="PURCHASE"
            parties={[{ id: "v1", code: "V0001", name: "Vendor" }]}
            accounts={[
              { id: "a-lyd", ref: "A1", name: "Cash", currency: "LYD", color: null },
              { id: "a-usd", ref: "A2", name: "Bank", currency: "USD", color: null },
            ]}
            initialPartyId="v1"
          />
        </I18nProvider>,
      );
    });

    const footer = container.querySelector("tfoot")!.textContent ?? "";
    expect(footer).toContain("USD");
    expect(footer).not.toContain("LYD");
  });
});
