// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// The counter's Cash/Transfer choice (Phase 1c, Decision 7): a dollar-listed
// part goes on the sale at the chosen type's rate, switching re-prices it, the
// method defaults from the drawer, and the sale always posts as LYD.
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/modules/invoices/actions", () => ({
  searchProductsAction: async () => ({ rows: [], total: 0 }),
  sellAtCounterAction: async () => ({}),
}));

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
  costPriceBase: "350",
  taxRate: "0",
  onHand: "5",
  reserved: "0",
  available: "5",
  warehouses: [{ id: "w1", name: "Shelf", quantity: "5" }],
  reservations: [],
};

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

async function render(bankRate: string | null = "7.5") {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian" }}>
        <CounterSaleBuilder
          warehouses={[{ id: "w1", name: "Shelf" }]}
          accounts={[
            { id: "bank", name: "Bank", currency: "LYD", type: "CURRENT" },
            { id: "drawer", name: "Drawer", currency: "LYD", type: "CASH" },
          ]}
          baseCurrency="LYD"
          initialProducts={[product]}
          initialTotal={1}
          locale="en"
          dailyRates={{ USD: "7", LYD: null }}
          dailyBankRate={bankRate}
        />
      </I18nProvider>,
    );
  });
  return dict;
}

const payload = () =>
  JSON.parse(container.querySelector<HTMLInputElement>('input[name="payload"]')!.value) as {
    currency: string;
    rateType: string;
    lines: { unitPrice: string; quantity: string }[];
  };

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

async function addRetail() {
  const qty = container.querySelector<HTMLInputElement>('input[aria-label="Qty"]')!;
  await act(async () => setValue(qty, "1"));
  // The retail price cell is the button that adds the line at it.
  const retail = container.querySelector<HTMLButtonElement>('button[title="Add at the retail price"]')!;
  await act(async () => retail.click());
}

describe("counter builder: cash or transfer", () => {
  it("defaults to transfer from a bank account and prices the dollar part at the bank rate", async () => {
    await render();
    await addRetail();

    expect(payload()).toMatchObject({ currency: "LYD", rateType: "BANK", lines: [{ unitPrice: "750.00" }] });
    expect(container.textContent).toContain("Priced at Bank (مصرف) 7.5");
  });

  it("switching to cash re-prices the line at the cash rate", async () => {
    await render();
    await addRetail();

    await act(async () => container.querySelector<HTMLElement>("#counter-method-cash")!.click());

    expect(payload()).toMatchObject({ rateType: "CASH", lines: [{ unitPrice: "700.00" }] });
  });

  it("a typed price survives adding the part again and switching to cash", async () => {
    await render();
    await addRetail();
    // The line's unit-price cell, holding the converted price.
    const price = [...container.querySelectorAll<HTMLInputElement>("input")].find((i) => i.value === "750.00")!;
    await act(async () => setValue(price, "720"));
    await addRetail();

    await act(async () => container.querySelector<HTMLElement>("#counter-method-cash")!.click());

    expect(payload()).toMatchObject({ rateType: "CASH", lines: [{ unitPrice: "720", quantity: "2" }] });
  });

  it("a cash drawer defaults to cash", async () => {
    await render();
    const select = container.querySelector<HTMLSelectElement>("#counter-account")!;
    await act(async () => setValue(select, "drawer"));
    await addRetail();

    expect(payload()).toMatchObject({ rateType: "CASH", lines: [{ unitPrice: "700.00" }] });
  });

  it("will not submit a transfer without today's bank rate", async () => {
    await render(null);
    await addRetail();

    const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(payload().rateType).toBe("BANK");
    expect(submit.disabled).toBe(true);
  });
});
