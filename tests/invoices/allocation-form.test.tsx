// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

const nothing = async () => ({});
vi.mock("@/modules/invoices/actions", () => ({
  deliverInvoiceAction: nothing, confirmOrderAction: nothing, cancelOrderAction: nothing, createInvoiceFromOrderAction: nothing,
  confirmPurchaseOrderAction: nothing, cancelPurchaseOrderAction: nothing, createInvoiceFromPOAction: nothing,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
const { DeliveryBuilder } = await import("@/modules/invoices/components/delivery-builder");
const { OrderActions } = await import("@/modules/invoices/components/order-actions");
const { PurchaseOrderActions } = await import("@/modules/invoices/components/purchase-order-actions");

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
async function show(node: React.ReactNode) {
  const dict = await getDictionary("en");
  await act(async () =>
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>{node}</I18nProvider>,
    ),
  );
}
const submit = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const deliver = (names: string[]) =>
  show(
    <DeliveryBuilder
      heading={{ title: "Deliver" }}
      invoiceId="i"
      products={[{ productId: "p", label: "Filter", required: "2" }]}
      warehouses={names.map((name) => ({ id: name, ref: name, name }))}
      stock={{ p: Object.fromEntries(names.map((n) => [n, "5"])) }}
    />,
  );

it("is not called ready until a warehouse is chosen", async () => {
  await deliver(["A", "B"]);
  expect(submit().disabled).toBe(true);
  expect(container.textContent).not.toContain("Ready to deliver");
  expect(container.textContent).toContain("Choose a warehouse");
});

it("the only warehouse there is needs no choosing", async () => {
  await deliver(["A"]);
  expect(submit().disabled).toBe(false);
  expect(container.textContent).toContain("Ready to deliver");
});

it.each([["sale", OrderActions], ["purchase", PurchaseOrderActions]])(
  "a %s order offers cancel only until its invoice is issued",
  async (_, Actions) => {
    const cancel = () => container.textContent!.includes("Cancel order");
    await show(<Actions orderId="o" status="CONFIRMED" invoice={{ id: "i", status: "DRAFT" }} />);
    expect(cancel()).toBe(true);
    await show(<Actions orderId="o" status="CONFIRMED" invoice={{ id: "i", status: "VALIDATED" }} />);
    expect(cancel()).toBe(false);
  },
);
