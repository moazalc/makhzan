// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { RatesProvider } from "@/components/providers/rates-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// A purchase can be looked at and typed in dinars; what is saved is dollars.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/invoices/actions", () => ({
  createPurchaseOrderAction: async () => ({}),
  updatePurchaseOrderAction: async () => ({}),
  updateVendorInvoiceAction: async () => ({}),
  searchPurchasableProductsAction: async () => ({ rows: [], total: 0 }),
  getPriceHistoryAction: async () => [],
}));
vi.mock("@/modules/money/actions", () => ({ shownRatesAction: async () => null }));
const { PurchaseOrderBuilder } = await import("@/modules/invoices/components/purchase-order-builder");

let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider
        value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD", currencies: ["USD", "LYD"] } as never}
      >
        <RatesProvider rates={{ LYD: { rate: "1", since: null }, USD: { rate: "7", since: null, bank: { rate: "7.5", since: null } } }}>
          <PurchaseOrderBuilder
            heading={{ title: "PO", subtitle: "" }}
            vendors={[{ id: "v1", code: "V1", name: "Alpha" }]}
            initialProducts={[]}
            initialTotal={0}
            pageSize={20}
            locale="en"
            mainCurrency="USD"
            edit={{
              id: "o1", kind: "order", customerId: "v1", note: "", discountPct: "0", currency: "USD", perMain: "", backHref: "/",
              lines: [{ productId: "p1", description: "Pad", quantity: "3", unitPrice: "10.01", discountPct: "0", taxRate: "0" }],
            }}
          />
        </RatesProvider>
      </I18nProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const payload = () => JSON.parse(container.querySelector<HTMLInputElement>('input[name="payload"]')!.value);
const saved = () => [payload().currency, payload().shown, payload().lines[0].unitPrice];
const boxes = () => [...container.querySelectorAll("input")].map((i) => i.value);
async function set(el: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
const currency = () => container.querySelector<HTMLSelectElement>("select#currency")!;

it("shows the dinars and still saves the dollars, to the cent", async () => {
  expect(saved()).toEqual(["USD", undefined, "10.01"]);
  await set(currency(), "LYD");
  expect(boxes()).toContain("70.07");
  expect(saved()).toEqual(["USD", { currency: "LYD", rate: "7" }, "10.01"]);
  // Back again: the same price, not one rounded twice.
  await set(currency(), "USD");
  expect(saved()).toEqual(["USD", undefined, "10.01"]);
});

it("a price typed in dinars is saved in dollars at the order's rate", async () => {
  await set(currency(), "LYD");
  const price = [...container.querySelectorAll("input")].find((i) => i.value === "70.07")!;
  await set(price, "140");
  expect(saved()).toEqual(["USD", { currency: "LYD", rate: "7" }, "20.00"]);
});
