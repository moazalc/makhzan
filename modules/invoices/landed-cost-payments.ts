import type { Currency } from "@/lib/generated/prisma/client";

/**
 * A landed cost's settlement history, normalized for its table.
 *
 * The service already flattens the two shapes a payment can take — cash out of
 * an account, or the vendor fronting it onto their آجل — into one object with a
 * `paidBy` discriminator and a null half. This turns that into a row: one party
 * with one link, whichever kind it was, so the column renderer has no branching
 * left to do and the branch itself is testable.
 */
export type LandedCostPaymentInput = {
  id: string;
  paidBy: "CASH" | "VENDOR";
  lineLabel: string | null;
  /** In the main currency — its share of the document's paid figure. */
  amountMain: string;
  /** In the cost's own currency — what was actually settled. */
  lineAmount: string;
  lineCurrency: Currency | null;
  /** The cost's own rate, as "1 USD = N". */
  perMain: string;
  date: Date;
  accountId: string | null;
  accountName: string | null;
  accountNameEn: string | null;
  accountCurrency: Currency | null;
  ref: string | null;
  externalRef: string | null;
  cashAmount: string | null;
  vendorId: string | null;
  vendorName: string | null;
};

export type LandedCostPaymentRow = {
  id: string;
  /** Cash left an account, or the vendor paid and we now owe them. */
  kind: "PAYMENT" | "VENDOR";
  date: Date;
  /** Which cost on the shipment this settled; null on legacy document-level rows. */
  costLabel: string | null;
  /** The account or the vendor, whichever settled it — always one link. */
  party: { href: string; name: string; nameEn: string | null } | null;
  ref: string | null;
  externalRef: string | null;
  /** What was settled, in the cost's own currency. */
  amount: string;
  currency: Currency | null;
  /** The same settlement in the main currency — the column the footer totals. */
  amountMain: string;
  perMain: string;
  /**
   * The cash that actually left the account, when the account was in a THIRD
   * currency: a dollar freight bill settled out of the dinar account explains
   * only half of itself without it. Null whenever the two agree, so the cell
   * stays quiet in the ordinary case.
   */
  cashLeg: { amount: string; currency: Currency } | null;
};

export function landedCostPaymentRows(
  payments: LandedCostPaymentInput[],
): LandedCostPaymentRow[] {
  return payments.map((p) => ({
    id: p.id,
    kind: p.paidBy === "VENDOR" ? ("VENDOR" as const) : ("PAYMENT" as const),
    date: p.date,
    costLabel: p.lineLabel,
    party:
      p.paidBy === "VENDOR"
        ? p.vendorId
          ? { href: `/third-parties/${p.vendorId}`, name: p.vendorName ?? "", nameEn: null }
          : null
        : p.accountId
          ? {
              href: `/banking/${p.accountId}`,
              name: p.accountName ?? "",
              nameEn: p.accountNameEn,
            }
          : null,
    ref: p.ref,
    externalRef: p.externalRef,
    amount: p.lineAmount,
    currency: p.lineCurrency,
    amountMain: p.amountMain,
    perMain: p.perMain,
    cashLeg:
      p.paidBy === "CASH" &&
      p.cashAmount !== null &&
      p.accountCurrency !== null &&
      p.accountCurrency !== p.lineCurrency
        ? { amount: p.cashAmount, currency: p.accountCurrency }
        : null,
  }));
}
