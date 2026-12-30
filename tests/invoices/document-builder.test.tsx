// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { RatesProvider } from "@/components/providers/rates-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { ShownRates } from "@/lib/cross-rate";

// One screen for a counter sale, a sale and a purchase. Prices can be looked at
// and typed in dinars, at the cash or the bank rate; what is saved is dollars.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/invoices/actions", () => {
  const nothing = async () => ({});
  const none = async () => ({ rows: [], total: 0 });
  return {
    createOrderAction: nothing,
    updateOrderAction: nothing,
    updateInvoiceAction: nothing,
    createPurchaseOrderAction: nothing,
    updatePurchaseOrderAction: nothing,
    updateVendorInvoiceAction: nothing,
    sellAtCounterAction: nothing,
    searchProductsAction: none,
    searchPurchasableProductsAction: none,
    getLastOrderAction: async () => null,
    getPriceHistoryAction: async () => ({}),
  };
});
vi.mock("@/modules/money/actions", () => ({ shownRatesAction: async () => null }));

const { DocumentBuilder } = await import("@/modules/invoices/components/document-builder");
type Props = React.ComponentProps<typeof DocumentBuilder>;
type Kind = Props["kind"];

const product = {
  id: "p1", ref: "P1", label: "Filter", unit: "pc", oemNumber: null, alternativeNumber: null, carName: null,
  manufacturer: null, currency: "USD", retailPrice: "100", sellPrice: "90", costPriceMain: "80", taxRate: "0",
  onHand: "5", reserved: "0", available: "5", warehouses: [{ id: "w1", name: "Shelf", quantity: "5" }], reservations: [],
};
const RATES: ShownRates = {
  LYD: { rate: "1", since: null },
  USD: { rate: "7", since: "2026-12-20T09:00:00.000Z", bank: { rate: "7.5", since: null } },
};
const DRAWERS = [
  { id: "usd", name: "Dollar drawer", currency: "USD" },
  { id: "lyd", name: "Dinar drawer", currency: "LYD" },
];
const KINDS: Kind[] = ["counter", "sale", "purchase"];
/** What the first click on each screen's price adds. */
const PRICE = { counter: ["Add at the retail price", 100], sale: ["Add at the retail price", 100], purchase: ["Add at this cost", 80] } as const;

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

async function render(kind: Kind, over: Partial<Props> & { rates?: ShownRates; listed?: string; empty?: boolean } = {}) {
  const { rates = RATES, listed, empty, ...props } = over;
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider
        value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD", currencies: ["USD", "LYD"] }}
      >
        <RatesProvider rates={rates}>
          <DocumentBuilder
            kind={kind}
            heading={{ title: "Doc" }}
            parties={[{ id: "c1", code: "C1", name: "Alpha" }]}
            initialPartyId="c1"
            warehouses={[{ id: "w1", name: "Shelf" }]}
            accounts={DRAWERS}
            initialProducts={[listed ? { ...product, currency: listed, retailPrice: "700" } : product]}
            initialTotal={1}
            pageSize={20}
            locale="en"
            {...props}
          />
        </RatesProvider>
      </I18nProvider>,
    ),
  );
  if (!props.edit && !empty) await add(kind, "1");
}

async function add(kind: Kind, quantity: string, how: "price" | "enter" = "price") {
  const qty = container.querySelector<HTMLInputElement>('input[aria-label="Qty"]')!;
  await set(qty, quantity);
  await act(async () => {
    if (how === "enter") qty.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else container.querySelector<HTMLButtonElement>(`button[title="${PRICE[kind][0]}"]`)!.click();
  });
}
// Through the prototype's setter, so React's value tracker sees the change.
async function set(el: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
const $ = <T extends HTMLElement>(id: string) => container.querySelector<T>(`#${id}`)!;
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent!.trim().startsWith(text))!;
const tap = (text: string) => act(async () => button(text).click());
const box = (value: string) => [...container.querySelectorAll("input")].find((i) => i.value === value)!;
const payload = () => JSON.parse(container.querySelector<HTMLInputElement>('input[name="payload"]')!.value);
const saved = () => Number(payload().lines[0].unitPrice);
const submit = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
/** The rate the document is saved with, whichever way the kind carries it. */
const savedRate = (kind: Kind) => (kind === "counter" ? payload().rate : payload().shown?.rate);

it("only the counter has a second button, which asks for the receipt", async () => {
  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].map((b) => [b.textContent, b.name, b.value]);
  await render("counter");
  expect(buttons()).toEqual([["Sell", "", ""], ["Sell & print", "then", "print"]]);
  await render("sale");
  expect(buttons()).toHaveLength(1);
});

describe.each(KINDS)("%s", (kind) => {
  const price = PRICE[kind][1];

  it("offers the cash and the bank rate before anything is picked", async () => {
    await render(kind, { empty: true });
    expect(button("Cash").disabled).toBe(false);
    expect(button("Bank").disabled).toBe(false);
  });

  it("the bank rate shows the prices in dinars and saves the dollars", async () => {
    await render(kind);
    expect([saved(), savedRate(kind)]).toEqual([price, undefined]);
    await tap("Bank");
    expect($<HTMLSelectElement>("currency").value).toBe("LYD");
    expect(box((price * 7.5).toFixed(2))).toBeTruthy();
    expect([saved(), savedRate(kind)]).toEqual([price, "7.5"]);
    await tap("Cash");
    expect(box((price * 7).toFixed(2))).toBeTruthy();
    expect([saved(), savedRate(kind)]).toEqual([price, "7"]);
    // Back again: the same price, not one rounded twice.
    await set($<HTMLSelectElement>("currency"), "USD");
    expect([saved(), savedRate(kind)]).toEqual([price, undefined]);
    expect(submit().disabled).toBe(false);
  });

  it("a price typed in dinars is saved in dollars at the document's rate", async () => {
    await render(kind);
    await tap("Cash");
    await set(box((price * 7).toFixed(2)), "140");
    expect(saved()).toBe(20);
  });

  // The total turning up with the first part pushed the list down a row, under
  // the finger of whoever was tapping.
  it("shows the total, and the same bar, before the first part", async () => {
    await render(kind, { empty: true });
    const layout = () => [container.querySelector("header, form > div")!.childElementCount, container.textContent!.includes("Total:")];
    expect(container.textContent).toContain("Total:");
    const before = layout();
    await act(async () => container.querySelector<HTMLButtonElement>('tbody button[aria-label="Add"]')!.click());
    expect(layout()).toEqual(before);
  });

  it("a rate is dated only when it is not from today, and before it is picked", async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
    const rates = (since: string) => ({ LYD: { rate: "1", since }, USD: { rate: "7", since, bank: { rate: "8", since } } });
    await render(kind, { rates: rates(day(0)) });
    expect(container.textContent).not.toContain("Latest rate");
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(kind, { rates: rates(day(5)) });
    expect(container.textContent).toContain("Latest rate");
  });

  it("one tap on + adds one", async () => {
    await render(kind); // already one on it
    const plus = () => container.querySelector<HTMLButtonElement>('tbody button[aria-label="Add"]')!;
    await act(async () => plus().click());
    await act(async () => plus().click());
    expect(Number(payload().lines[0].quantity)).toBe(3);
  });

  it("adding a part again adds to it, and only a tapped price changes the price", async () => {
    await render(kind);
    await set(box(kind === "purchase" ? "80.00" : "100"), "95");
    await add(kind, "2", "enter");
    expect(payload().lines).toMatchObject([{ quantity: "3", unitPrice: "95" }]);
    await add(kind, "1");
    expect(payload().lines[0].quantity).toBe("4");
    expect(saved()).toBe(price);
  });

  it("says so when no bank rate has been entered", async () => {
    await render(kind, { rates: { ...RATES, USD: { rate: "7", since: null } } });
    expect(button("Bank").disabled).toBe(true);
    expect(container.textContent).toContain("No bank rate entered yet");
  });

  it("with no rate on file it asks for one", async () => {
    await render(kind, { rates: { LYD: { rate: "1", since: null }, USD: null } });
    await set($<HTMLSelectElement>("currency"), "LYD");
    expect(container.textContent).toContain("No rate on file");
    expect(submit().disabled).toBe(true);
    await set($<HTMLInputElement>("rate"), "7.1");
    expect(submit().disabled).toBe(false);
    expect([saved(), savedRate(kind)]).toEqual([price, "7.1"]);
  });
});

describe("the counter's cash", () => {
  it("goes to the drawer of the currency it is paid in, worked out in dinars", async () => {
    await render("counter");
    expect(payload()).toMatchObject({ accountId: "usd" });
    await tap("Cash");
    expect(payload()).toMatchObject({ accountId: "lyd", rate: "7" });
    expect(payload().collected).toBeUndefined();
    expect($<HTMLInputElement>("cash-taken").value).toBe("700.00");
  });

  it("asks for the dinars that were agreed, not a cent off", async () => {
    await render("counter");
    await tap("Cash");
    await set(box("700.00"), "100");
    // $14.29 at 7 is 100.03; the customer was told 100.
    expect(saved()).toBe(14.29);
    expect($<HTMLInputElement>("cash-taken").value).toBe("100.00");
    expect(payload().collected).toBe("100");
  });

  it("sends rounded cash, and blocks more than rounding", async () => {
    await render("counter");
    await tap("Cash");
    await set($<HTMLInputElement>("cash-taken"), "695");
    expect(payload().collected).toBe("695");
    expect(submit().disabled).toBe(false);
    await set($<HTMLInputElement>("cash-taken"), "600");
    expect(submit().disabled).toBe(true);
    expect(container.textContent).toContain("more than rounding");
  });

  it("one drawer currency leaves nothing to pick", async () => {
    await render("counter", { accounts: [DRAWERS[0]!] });
    expect($("currency")).toBeNull();
    expect($("rate")).toBeNull();
  });
});

describe("a sale", () => {
  it("a part still listed in dinars goes on in dollars", async () => {
    await render("sale", { listed: "LYD" });
    expect(saved()).toBe(100);
    await tap("Cash");
    expect(box("700.00")).toBeTruthy();
  });

  it("an old dinar draft stays a dinar draft", async () => {
    await render("sale", {
      edit: {
        id: "o1", kind: "order", customerId: "c1", note: "", discountPct: "0", currency: "LYD", perMain: "6.8", owedIn: "LYD", backHref: "/",
        lines: [{ productId: "p1", description: "Filter", quantity: "1", unitPrice: "680", discountPct: "0", taxRate: "0" }],
      },
    });
    expect($<HTMLSelectElement>("currency").disabled).toBe(true);
    expect(payload()).toMatchObject({ currency: "LYD", perMain: "6.8", lines: [{ unitPrice: "680" }] });
    expect(payload().shown).toBeUndefined();
  });
});
