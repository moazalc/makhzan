import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { cents, credit, currencyPerUsd, debit, requireCost, requireUsd, usdHeld } from "./lines";
import { RuleError, type RuleEntry } from "./types";

export type SaleInvoiceFacts = {
  /** Invoice.id */
  invoiceId: string;
  /** Invoice.date */
  date: Date;
  /** Invoice.customerId */
  customerId: string;
  /** Invoice.currency */
  currency: Currency;
  /** Invoice.exchangeRate */
  exchangeRate: Prisma.Decimal;
  /** Invoice.usdRate */
  usdRate: Prisma.Decimal | null;
  /** Invoice.total */
  total: Prisma.Decimal;
  /** Invoice.subtotalUsd */
  subtotalUsd: Prisma.Decimal | null;
  /** Invoice.taxTotalUsd */
  taxTotalUsd: Prisma.Decimal | null;
  /** Invoice.totalUsd */
  totalUsd: Prisma.Decimal | null;
  /** Invoice.bankRateDiffUsd; null/0 except bank-priced counter sales */
  bankRateDiffUsd: Prisma.Decimal | null;
};

/** Validating a sale invoice books the sale: Dr receivables, Cr sales, bank rate difference and tax. */
export function issueSaleInvoice(f: SaleInvoiceFacts): RuleEntry {
  const totalUsd = requireUsd(f.totalUsd, "Invoice.totalUsd");
  const subtotalUsd = requireUsd(f.subtotalUsd, "Invoice.subtotalUsd");
  const taxUsd = requireUsd(f.taxTotalUsd, "Invoice.taxTotalUsd");
  const gapUsd = f.bankRateDiffUsd ?? new Prisma.Decimal(0);
  if (!totalUsd.equals(subtotalUsd.plus(taxUsd))) {
    throw new RuleError("INVALID_FACTS", "Invoice.totalUsd is not subtotalUsd + taxTotalUsd");
  }
  const rate = currencyPerUsd(f.currency, f.exchangeRate, f.usdRate);
  return {
    date: f.date,
    sourceType: "INVOICE",
    sourceId: f.invoiceId,
    lines: [
      ...debit({ system: "receivables" }, totalUsd, { amount: f.total, currency: f.currency, rate }, { counterpartyId: f.customerId }),
      ...credit({ system: "sales" }, subtotalUsd.minus(gapUsd), usdHeld(subtotalUsd.minus(gapUsd))),
      ...credit({ system: "bankRateDifference" }, gapUsd, usdHeld(gapUsd)),
      ...credit({ system: "tax" }, taxUsd, usdHeld(taxUsd)),
    ],
  };
}

export type DeliveryFacts = {
  /** Delivery.id */
  deliveryId: string;
  /** Delivery.deliveredAt */
  date: Date;
  /** DeliveryLine rows */
  lines: {
    productId: string;
    /** DeliveryLine.quantity */
    quantity: Prisma.Decimal;
    /** DeliveryLine.unitCostUsd */
    unitCostUsd: Prisma.Decimal | null;
  }[];
};

/** Delivering books cost of goods sold: Dr cogs, Cr stock per line at its movement cost. */
export function deliverSale(f: DeliveryFacts): RuleEntry {
  const lines = f.lines.flatMap((l) => {
    const usd = cents(l.quantity.times(requireCost(l.unitCostUsd, "DeliveryLine.unitCostUsd")));
    const tags = { productId: l.productId };
    return [
      ...debit({ system: "cogs" }, usd, usdHeld(usd), tags),
      ...credit({ system: "stock" }, usd, usdHeld(usd), tags),
    ];
  });
  return { date: f.date, sourceType: "DELIVERY", sourceId: f.deliveryId, lines };
}

export type DiscountFacts = {
  /** InvoiceDiscount.id */
  discountId: string;
  /** InvoiceDiscount.date */
  date: Date;
  /** Invoice.customerId */
  customerId: string;
  /** InvoiceDiscount.amount, invoice currency */
  amount: Prisma.Decimal;
  /** InvoiceDiscount.amountUsd */
  amountUsd: Prisma.Decimal | null;
  /** Invoice.currency */
  invoiceCurrency: Currency;
  /** Invoice.exchangeRate */
  invoiceExchangeRate: Prisma.Decimal;
  /** Invoice.usdRate */
  invoiceUsdRate: Prisma.Decimal | null;
};

/** A discount given after issue: Dr salesDiscounts, Cr receivables. */
export function giveDiscount(f: DiscountFacts): RuleEntry {
  const usd = requireUsd(f.amountUsd, "InvoiceDiscount.amountUsd");
  const rate = currencyPerUsd(f.invoiceCurrency, f.invoiceExchangeRate, f.invoiceUsdRate);
  return {
    date: f.date,
    sourceType: "INVOICE_DISCOUNT",
    sourceId: f.discountId,
    lines: [
      ...debit({ system: "salesDiscounts" }, usd, usdHeld(usd)),
      ...credit({ system: "receivables" }, usd, { amount: f.amount, currency: f.invoiceCurrency, rate }, { counterpartyId: f.customerId }),
    ],
  };
}
