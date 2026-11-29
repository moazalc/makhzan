// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { PaymentMethodField } from "@/modules/invoices/components/payment-method-field";

// ---------------------------------------------------------------------------
// Cash or transfer for a USD debt paid in dinars (Phase 1c): the dinars shown
// follow the chosen type's daily rate, and Transfer is disabled — not silently
// swapped for Cash — while no bank rate is entered today.
// ---------------------------------------------------------------------------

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

async function render(value: "CASH" | "BANK", bankRate: string | null) {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian" }}>
        <form>
          <PaymentMethodField
            id="m"
            name="rateType"
            value={value}
            onValueChange={() => {}}
            amount={1000}
            accountCurrency="LYD"
            cashRate="7"
            bankRate={bankRate}
          />
        </form>
      </I18nProvider>,
    );
  });
  return dict.invoices.payment;
}

describe("PaymentMethodField", () => {
  it("shows the dinars at the transfer's bank rate and submits the method", async () => {
    await render("BANK", "7.5");
    expect(container.textContent).toContain("7,500.00");
    expect(container.querySelector<HTMLInputElement>('input[name="rateType"]')!.value).toBe("BANK");
  });

  it("shows the dinars at the cash rate for cash", async () => {
    await render("CASH", "7.5");
    expect(container.textContent).toContain("7,000.00");
  });

  it("disables Transfer with a hint when no bank rate is entered today", async () => {
    const t = await render("CASH", null);
    expect(container.textContent).toContain(t.noBankRateToday);
    expect(container.querySelector<HTMLInputElement>("#m-bank")!.disabled).toBe(true);
    expect(container.querySelector<HTMLInputElement>("#m-cash")!.disabled).toBe(false);
  });
});
