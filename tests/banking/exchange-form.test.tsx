// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { RatesProvider } from "@/components/providers/rates-provider";
import type { ShownRates } from "@/lib/cross-rate";
import { getDictionary } from "@/lib/i18n/dictionaries";

// What the money forms ask for: two amounts for an exchange, one rate for a
// payment, and nothing at all when everything is in the main currency.

const submitted: FormData[] = [];
const fake = async (_prev: unknown, fd: FormData) => {
  submitted.push(fd);
  return { errors: { _form: ["INSUFFICIENT_FUNDS"] } };
};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
}));
vi.mock("@/modules/banking/actions", () => ({ createTransferAction: fake }));
vi.mock("@/modules/money/actions", () => ({ shownRatesAction: async () => null }));

const { TransferForm } = await import("@/modules/banking/components/transfer-form");
const { DealRateField } = await import("@/components/ui/deal-rate-field");

const ACCOUNTS = (["LYD", "USD", "LYD"] as const).map((currency, i) => ({
  id: `acc-${i}`, ref: `B${i}`, name: `Account ${i}`, currency, color: null, isDefault: i === 0,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  submitted.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function show(
  node: React.ReactNode,
  rates: ShownRates = { LYD: { rate: "1", since: null }, USD: { rate: "7.3", since: null } },
) {
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <RatesProvider rates={rates}>{node}</RatesProvider>
      </I18nProvider>,
    ),
  );
  return dict;
}

const input = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("an exchange asks for both amounts, suggests the second and shows the rate they make", async () => {
  const dict = await show(<TransferForm accounts={ACCOUNTS} />);
  await type(input("fromAmount")!, "1070");
  expect(input("toAmount")!.value).toBe("146.58");
  expect(container.textContent).toContain("1 USD = 7.2998 LYD");
  expect(container.textContent).toContain(dict.banking.transfer.exchange);
  expect(input("rate")).toBeNull();

  await type(input("toAmount")!, "100");
  expect(container.textContent).toContain("1 USD = 10.7 LYD");
  expect(container.textContent).toContain(dict.banking.transfer.farOff);
  await act(async () => container.querySelector("form")!.requestSubmit());
  expect([submitted[0]!.get("fromAmount"), submitted[0]!.get("toAmount")]).toEqual(["1070", "100"]);
});

it("offers both rates, and says what the exchange gains or loses before it is saved", async () => {
  // 7,300 dinars that cost $1,000.
  await show(<TransferForm accounts={ACCOUNTS} worth={{ "acc-0": { balance: "7300", worth: "1000" } }} />, {
    LYD: { rate: "1", since: null },
    USD: { rate: "7.3", since: null, bank: { rate: "8", since: null } },
  });
  await type(input("fromAmount")!, "730");
  const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent!.startsWith(name))!;
  expect(input("toAmount")!.value).toBe("100.00");
  expect(container.textContent).not.toMatch(/exchange (gain|loss):/);
  await act(async () => button("Bank").click());
  expect(input("toAmount")!.value).toBe("91.25");
  expect(container.textContent).toContain("8.75 exchange loss");
  await type(input("toAmount")!, "104");
  expect(container.textContent).toContain("4.00 exchange gain");
});

it("a rate box starts on cash and takes the bank rate in one tap", async () => {
  await show(<DealRateField id="r" currency="LYD" accountCurrency="LYD" amount="730" />, {
    LYD: { rate: "1", since: null },
    USD: { rate: "7.3", since: null, bank: { rate: "8", since: null } },
  });
  const box = () => container.querySelector<HTMLInputElement>("#r")!;
  expect(box().value).toBe("7.3");
  await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Bank"))!.click());
  expect(box().value).toBe("8");
});

it("two accounts in the same currency stay a plain transfer", async () => {
  await show(<TransferForm accounts={[ACCOUNTS[0]!, ACCOUNTS[2]!]} />);
  expect(input("toAmount")).toBeNull();
});

it.each([
  ["LYD", "LYD", "7.3"], // dinars from the drawer: what they are worth
  ["LYD", "USD", "7.3"], // a dinar bill from the dollar account
  ["USD", "LYD", "7.3"], // a dollar debt paid in dinars
])("a %s record through a %s account shows one box, in dinars to the dollar", async (currency, accountCurrency, shown) => {
  await show(<DealRateField id="r" currency={currency} accountCurrency={accountCurrency} amount="730" />);
  expect(container.querySelector<HTMLInputElement>("#r")!.value).toBe(shown);
});

it("asks for nothing when it is all in the main currency", async () => {
  await show(<DealRateField id="r" currency="USD" accountCurrency="USD" amount="730" />);
  expect(container.querySelector("input")).toBeNull();
});
