// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { FilterDef } from "@/components/data-table/filter-types";

// ---------------------------------------------------------------------------
// A filter with a long option list (a period's customers) is found by typing.
// ---------------------------------------------------------------------------

let query = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/reports/sales-margin",
  useSearchParams: () => new URLSearchParams(query),
}));

const { DataTableFilters } = await import("@/components/data-table/data-table-filters");

const names = ["Ali", "Basit", "Hassan", "Imad", "Khaled", "Mukhtar", "Nouri", "Omar", "Raqdaleen", "Tarek"];
const def: FilterDef = {
  id: "party",
  type: "multi-select",
  label: { en: "Customer", ar: "الزبون" },
  options: names.map((n) => ({ value: n.toLowerCase(), label: { en: n, ar: n } })),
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
  document.body.innerHTML = "";
  query = "";
});

function type(el: HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function open(defs: FilterDef[]) {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <DataTableFilters defs={defs} />
      </I18nProvider>,
    );
  });
  await act(async () => container.querySelector("button")!.click());
}

const shown = () => [...document.querySelectorAll("li button")].map((b) => b.textContent);

describe("searching a long filter list", () => {
  it("narrows the options as you type, keeping what is already picked", async () => {
    query = "party=tarek";
    await open([def]);
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Find…"]')!;
    expect(input).toBeTruthy();
    expect(shown()).toHaveLength(10);

    await act(async () => type(input, "ha"));
    expect(shown()).toEqual(["Hassan", "Khaled", "Tarek"]);
  });

  it("a short list has no box to type into", async () => {
    await open([{ ...def, options: def.options.slice(0, 5) }]);
    expect(document.querySelector('input[aria-label="Find…"]')).toBeNull();
  });
});
