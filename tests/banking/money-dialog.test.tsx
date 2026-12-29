// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { RatesProvider } from "@/components/providers/rates-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// Every dialog that pays or takes money against one record is the same form.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/" }));
vi.mock("@/modules/money/actions", () => ({ shownRatesAction: async () => null }));
vi.mock("@/modules/attachments/actions", () => ({}));
vi.mock("@/modules/attachments/components/deferred-attachment", async () => ({
  DeferredAttachmentField: () => <input type="file" />,
  uploadDeferred: async () => true,
  useDeferredAttachment: () => ({ file: null, setFile: () => {} }),
}));
const nothing = async () => ({});
vi.mock("@/modules/invoices/actions", () => ({
  registerPaymentAction: nothing, payVendorAction: nothing, refundCreditNoteAction: nothing,
}));
vi.mock("@/modules/banking/actions", () => ({
  payExpenseAction: nothing, paySalaryAction: nothing, repayLoanAction: nothing,
  createAdvanceAction: nothing, createAdvanceRepaymentAction: nothing,
}));

const { PaymentDialog } = await import("@/modules/invoices/components/payment-dialog");
const { PayVendorDialog } = await import("@/modules/invoices/components/pay-vendor-dialog");
const { RefundCreditNoteDialog } = await import("@/modules/invoices/components/refund-credit-note-dialog");
const { PayExpenseDialog } = await import("@/modules/banking/components/pay-expense-dialog");
const { PaySalaryDialog } = await import("@/modules/banking/components/pay-salary-dialog");
const { LoanRepayDialog } = await import("@/modules/banking/components/loan-repay-dialog");
const { AdvanceDialog } = await import("@/modules/banking/components/advance-dialog");

const accounts = (["LYD", "USD"] as const).map((currency) => ({
  id: currency, ref: currency, name: `${currency} drawer`, currency, color: null, isDefault: currency === "LYD",
}));
const money = { currency: "USD", accounts };
const DIALOGS: [string, React.ReactNode][] = [
  ["customer payment", <PaymentDialog key="1" {...money} invoiceId="i" customerId="c" remaining="100" canDiscount />],
  ["supplier payment", <PayVendorDialog key="2" {...money} invoiceId="i" vendorId="v" remaining="100" />],
  ["refund", <RefundCreditNoteDialog key="3" {...money} creditNoteId="n" refundable="100" />],
  ["expense", <PayExpenseDialog key="4" accounts={accounts} expenseCurrency="USD" expenseId="e" accountId={null} remaining="100" />],
  ["salary", <PaySalaryDialog key="5" {...money} payslipId="p" remaining="100" advanceOutstanding="0" />],
  ["loan repayment", <LoanRepayDialog key="6" {...money} loanId="l" />],
  ["advance", <AdvanceDialog key="7" {...money} employeeId="e" mode="give" />],
  ["advance repayment", <AdvanceDialog key="8" {...money} employeeId="e" mode="repay" />],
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

async function open(node: React.ReactNode) {
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD", currencies: ["USD", "LYD"] }}>
        <RatesProvider
          rates={{ LYD: { rate: "1", since: null }, USD: { rate: "7", since: null, bank: { rate: "7.5", since: null } } }}
        >
          {node}
        </RatesProvider>
      </I18nProvider>,
    ),
  );
  await act(async () => container.querySelector("button")!.click());
}
const field = <T extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<T>(`form [name="${name}"]`)!;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("form button")].find((b) => b.textContent!.trim().startsWith(text));
async function set(el: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}

describe.each(DIALOGS)("%s", (name, node) => {
  it("takes the cash or the bank rate for an account in another currency", async () => {
    await open(node);
    await set(field("accountId"), "LYD");
    expect(field("rate").value).toBe("7");
    await act(async () => button("Bank")!.click());
    expect(field("rate").value).toBe("7.5");
    // Another account is another pair of currencies: the rate does not follow.
    await set(field("accountId"), "USD");
    expect(field("rate")).toBeNull();
  });

  it("asks for the same things in the same order", async () => {
    await open(node);
    const names = [...document.querySelectorAll<HTMLInputElement>("form [name]")].map((e) => e.name);
    const shared = ["amount", "accountId", "date", "note", "externalRef"];
    expect(names.filter((n) => shared.includes(n))).toEqual(shared);
  });

  // A loan with no account chosen moves no cash, so that one is never assumed.
  it("opens on the account in the record's currency", async () => {
    await open(node);
    expect(field("accountId").value).toBe(name === "loan repayment" ? "" : "USD");
  });
});

it("a payment over what is owed has to be kept as credit before it can be saved", async () => {
  await open(DIALOGS[0]![1]);
  const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
  await set(field("amount"), "120");
  expect(submit().disabled).toBe(true);
  await act(async () => document.querySelector<HTMLElement>('form input[type="checkbox"]')!.click());
  expect(submit().disabled).toBe(false);
});
