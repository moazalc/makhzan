import { describe, expect, it } from "vitest";
import { defaultPaymentAccountId } from "@/modules/invoices/payment-defaults";

// The account a pay / receive dialog opens on. A USD bill opening on a dinar
// account was how a USD payment came to be shown — and made — in LYD.
describe("defaultPaymentAccountId", () => {
  const accounts = [
    { id: "lyd-cash", currency: "LYD" },
    { id: "usd-bank", currency: "USD" },
    { id: "usd-cash", currency: "USD" },
  ];

  it("opens on the first account in the invoice's currency", () => {
    expect(defaultPaymentAccountId(accounts, "USD")).toBe("usd-bank");
    expect(defaultPaymentAccountId(accounts, "LYD")).toBe("lyd-cash");
  });

  it("falls back to the first account when none holds that currency", () => {
    expect(defaultPaymentAccountId(accounts, "EUR")).toBe("lyd-cash");
  });

  it("is empty when there are no accounts", () => {
    expect(defaultPaymentAccountId([], "USD")).toBe("");
  });
});
