// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { AccountForm } from "@/modules/banking/components/account-form";

// A locked currency box is disabled, and a disabled box posts nothing, so the
// form has to send the currency some other way or every other edit is refused.

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));

const initial = {
  id: "a1", ref: "B1", name: "حساب", nameEn: "", type: "CASH", currency: "LYD", color: "", isDefault: false,
  minAllowed: "", minThreshold: "", bankName: "", accountNumber: "", iban: "", note: "",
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

async function show(currencyLocked: boolean) {
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider
        value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD", currencies: ["USD", "LYD"] } as never}
      >
        <AccountForm action={async () => ({})} initial={initial} currencyLocked={currencyLocked} />
      </I18nProvider>,
    ),
  );
  return {
    dict,
    box: container.querySelector<HTMLSelectElement>("select#currency")!,
    posted: new FormData(container.querySelector("form")!).getAll("currency"),
  };
}

it("a locked currency is shown, cannot be changed, says why, and is still posted", async () => {
  const { box, posted, dict } = await show(true);
  expect(box.value).toBe("LYD");
  expect(box.disabled).toBe(true);
  expect(posted).toEqual(["LYD"]);
  expect(container.textContent).toContain(dict.banking.fields.currencyLockedHint);
});

it("an account nothing has moved in keeps an open box", async () => {
  const { box, posted } = await show(false);
  expect(box.disabled).toBe(false);
  expect(posted).toEqual(["LYD"]);
});
