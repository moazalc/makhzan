// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// The return screen's Confirm button for the counter's customer. A walk-in
// return must hand the money back on the spot (the server refuses anything
// else), so with no account to pay from, Confirm must not be offered at all —
// it used to stay enabled and fail with WALK_IN_REQUIRES_PAYMENT.
// ---------------------------------------------------------------------------

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/invoices/actions", () => ({ createReturnAction: async () => ({}) }));

const { ReturnBuilder } = await import("@/modules/invoices/components/return-builder");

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

async function renderWalkIn(accounts: { id: string; name: string; currency: string; color: null }[]) {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <ReturnBuilder
          heading={{ title: "Return" }}
          invoiceId="inv-1"
          invoiceDate="2026-01-01"
          direction="SALE"
          currency="LYD"
          perMain={5}
          docDiscountPct="0"
          lines={[
            {
              lineId: "l1",
              productId: null,
              description: "Filter",
              unitPrice: "80",
              discountPct: "0",
              taxRate: "0",
              invoiced: "1",
              credited: "0",
              remaining: "1",
            },
          ]}
          warehouses={[]}
          accounts={accounts}
          context={{ owed: "0", heldCredit: "0", isWalkIn: true, lineWarehouses: {}, discountLeft: "0", heldValue: "0", takenAt: null }}
        />
      </I18nProvider>,
    );
  });
  const qty = container.querySelector<HTMLInputElement>('input[aria-label^="Returning"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(qty, "1");
    qty.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
}

describe("ReturnBuilder, counter customer", () => {
  it("offers Confirm when there is a drawer to pay from", async () => {
    const confirm = await renderWalkIn([{ id: "a1", name: "Cash", currency: "LYD", color: null }]);
    expect(confirm.disabled).toBe(false);
  });

  it("withholds Confirm when nothing can pay the money back", async () => {
    const confirm = await renderWalkIn([]);
    expect(confirm.disabled).toBe(true);
  });
});
