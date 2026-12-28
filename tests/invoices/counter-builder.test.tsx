// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { RatesProvider } from "@/components/providers/rates-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { ShownRates } from "@/lib/cross-rate";

// The counter screen: priced in dollars, paid in either, with one rate.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/invoices/actions", () => ({
  searchProductsAction: async () => ({ rows: [], total: 0 }),
  sellAtCounterAction: async () => ({}),
}));
vi.mock("@/modules/money/actions", () => ({ shownRatesAction: async () => null }));

const { CounterSaleBuilder } = await import("@/modules/invoices/components/counter-sale-builder");

const product = {
  id: "p1",
  ref: "P1",
  label: "Filter",
  unit: "pc",
  oemNumber: null,
  alternativeNumber: null,
  carName: null,
  manufacturer: null,
  currency: "USD",
  retailPrice: "100",
  sellPrice: "90",
  costPriceMain: "80",
  taxRate: "0",
  onHand: "5",
  reserved: "0",
  available: "5",
  warehouses: [{ id: "w1", name: "Shelf", quantity: "5" }],
  reservations: [],
};

const RATES: ShownRates = {
  USD: { rate: "7", since: "2026-12-20T09:00:00.000Z" },
  LYD: { rate: "1", since: null },
};
const DRAWERS = [
  { id: "lyd", name: "Dinar drawer", currency: "LYD" },
  { id: "usd", name: "Dollar drawer", currency: "USD" },
];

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

async function render(over: { rates?: ShownRates; accounts?: typeof DRAWERS; listed?: string } = {}) {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <RatesProvider rates={over.rates ?? RATES}>
          <CounterSaleBuilder
            warehouses={[{ id: "w1", name: "Shelf" }]}
            accounts={over.accounts ?? DRAWERS}
            initialProducts={[over.listed ? { ...product, currency: over.listed, retailPrice: "700" } : product]}
            initialTotal={1}
            locale="en"
          />
        </RatesProvider>
      </I18nProvider>,
    );
  });
  const qty = container.querySelector<HTMLInputElement>('input[aria-label="Qty"]')!;
  await act(async () => setValue(qty, "1"));
  const retail = container.querySelector<HTMLButtonElement>('button[title="Add at the retail price"]')!;
  await act(async () => retail.click());
}

type Payload = { accountId: string; rate?: string; collected?: string; lines: { unitPrice: string }[] };
const payload = () => JSON.parse(container.querySelector<HTMLInputElement>('input[name="payload"]')!.value) as Payload;
const submit = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const $ = <T extends HTMLElement>(id: string) => container.querySelector<T>(`#${id}`)!;

// Through the prototype's setter, so React's value tracker sees the change.
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  if (el instanceof HTMLSelectElement) {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("the counter", () => {
  it("prices in dollars and works out the dinars to collect", async () => {
    await render();
    expect(payload()).toMatchObject({ accountId: "lyd", rate: "7", lines: [{ unitPrice: "100" }] });
    expect($<HTMLInputElement>("counter-cash").value).toBe("700.00");
    expect(container.textContent).toContain("Latest rate, entered");
    expect(submit().disabled).toBe(false);
  });

  it("paid in dollars there is no rate at all", async () => {
    await render();
    await act(async () => setValue($<HTMLSelectElement>("counter-paid-in"), "USD"));
    expect(payload()).toMatchObject({ accountId: "usd" });
    expect(payload().rate).toBeUndefined();
    expect($("counter-rate")).toBeNull();
    expect(submit().disabled).toBe(false);
  });

  it("one currency, no currency to pick", async () => {
    await render({ accounts: [DRAWERS[1]!] });
    expect($("counter-paid-in")).toBeNull();
    expect($("counter-rate")).toBeNull();
  });

  it("sends rounded cash, and blocks more than rounding", async () => {
    await render();
    await act(async () => setValue($<HTMLInputElement>("counter-cash"), "695"));
    expect(payload().collected).toBe("695");
    expect(submit().disabled).toBe(false);

    await act(async () => setValue($<HTMLInputElement>("counter-cash"), "600"));
    expect(submit().disabled).toBe(true);
    expect(container.textContent).toContain("more than rounding");
  });

  it("with no rate on file it asks for one", async () => {
    await render({ rates: { USD: null, LYD: { rate: "1", since: null } } });
    expect(container.textContent).toContain("No rate on file");
    expect(submit().disabled).toBe(true);
    await act(async () => setValue($<HTMLInputElement>("counter-rate"), "7.1"));
    expect(submit().disabled).toBe(false);
  });

  it("a part still listed in dinars goes on in dollars", async () => {
    await render({ listed: "LYD" });
    expect(payload().lines).toMatchObject([{ unitPrice: "100.00" }]);
  });
});
