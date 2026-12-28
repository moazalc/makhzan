// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// The manual entry form: line editor and the live balance indicator (plan
// Decisions 2 and 4). The action is mocked; only the DOM behaviour is under test.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
}));

vi.mock("@/modules/books/actions", () => ({
  postManualEntryAction: async () => ({}),
  ratesForDateAction: async (date: string) => (date === "2026-01-05" ? { LYD: "5", AED: "2" } : { LYD: "6.5", AED: "1.77" }),
}));

const { ManualEntryForm } = await import("@/components/books/manual-entry-form");

const ACCOUNTS = [
  { id: "a-cash", code: "1100", name: "الصندوق", nameEn: "Cash" },
  { id: "a-rent", code: "7100", name: "إيجار", nameEn: "Rent" },
  { id: "a-cap", code: "3100", name: "رأس المال", nameEn: null },
];
const RATES = { LYD: "6.5", AED: "1.77" };

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <ManualEntryForm accounts={ACCOUNTS} rates={RATES} />
      </I18nProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const field = (name: string, i: number) => container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[name="line-${name}"]`)[i]!;
const save = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;

function type(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function choose(el: HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("ManualEntryForm", () => {
  it("starts with two lines and Save disabled", () => {
    expect(container.querySelectorAll('[name="line-amount"]').length).toBe(2);
    expect(save().disabled).toBe(true);
  });

  it("shows the USD of an LYD line and the live difference", async () => {
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "LYD");
    });
    await act(async () => {
      type(field("amount", 0) as HTMLInputElement, "650");
    });
    expect(container.querySelector('[data-testid="line-usd-0"]')!.textContent).toBe("100.00");
    expect(container.querySelector('[data-testid="gap"]')!.textContent).toBe("100.00");
    expect(save().disabled).toBe(true);

    await act(async () => {
      type(field("amount", 1) as HTMLInputElement, "100");
    });
    expect(container.querySelector('[data-testid="gap"]')!.textContent).toBe("0.00");
    expect(save().disabled).toBe(false);
  });

  it("hides the rate for USD and prefills it for LYD", async () => {
    expect(container.querySelectorAll('[name="line-rate"]').length).toBe(0);
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "LYD");
    });
    expect((field("rate", 0) as HTMLInputElement).value).toBe("6.5");
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "AED");
    });
    expect((field("rate", 0) as HTMLInputElement).value).toBe("1.77");
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "USD");
    });
    expect(container.querySelectorAll('[name="line-rate"]').length).toBe(0);
  });

  it("refills unedited rates when the date changes, and leaves a hand-edited one", async () => {
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "LYD");
      choose(field("currency", 1) as HTMLSelectElement, "LYD");
    });
    await act(async () => {
      type(field("rate", 1) as HTMLInputElement, "7");
    });
    await act(async () => {
      type(container.querySelector('input[name="date"]')!, "2026-01-05");
    });
    expect((field("rate", 0) as HTMLInputElement).value).toBe("5");
    expect((field("rate", 1) as HTMLInputElement).value).toBe("7");
    // A later currency switch uses the new date's rates.
    await act(async () => {
      choose(field("currency", 0) as HTMLSelectElement, "AED");
    });
    expect((field("rate", 0) as HTMLInputElement).value).toBe("2");
  });

  it("lists only the accounts it is given", () => {
    const options = [...(field("account", 0) as HTMLSelectElement).options].map((o) => o.value).filter(Boolean);
    expect(options).toEqual(["a-cash", "a-rent", "a-cap"]);
  });
});
