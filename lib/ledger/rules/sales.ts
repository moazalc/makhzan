import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { cents, credit, currencyPerMain, debit, requireCost, requireMain, usdHeld } from "./lines";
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
  /** Invoice.subtotalMain */
  subtotalMain: Prisma.Decimal | null;
  /** Invoice.taxTotalMain */
  taxTotalMain: Prisma.Decimal | null;
  /** Invoice.totalMain */
  totalMain: Prisma.Decimal | null;
  /** Invoice.bankRateDiffMain; null/0 except bank-priced counter sales */
  bankRateDiffMain: Prisma.Decimal | null;
};

/** Validating a sale invoice books the sale: Dr receivables, Cr sales, bank rate difference and tax. */
export function issueSaleInvoice(f: SaleInvoiceFacts): RuleEntry {
  const totalMain = requireMain(f.totalMain, "Invoice.totalMain");
  const subtotalMain = requireMain(f.subtotalMain, "Invoice.subtotalMain");
  const taxMain = requireMain(f.taxTotalMain, "Invoice.taxTotalMain");
  const gapMain = f.bankRateDiffMain ?? new Prisma.Decimal(0);
  if (!totalMain.equals(subtotalMain.plus(taxMain))) {
    throw new RuleError("INVALID_FACTS", "Invoice.totalMain is not subtotalMain + taxTotalMain");
  }
  const rate = currencyPerMain(f.currency, f.exchangeRate, f.usdRate);
  return {
    date: f.date,
    sourceType: "INVOICE",
    sourceId: f.invoiceId,
    lines: [
      ...debit({ system: "receivables" }, totalMain, { amount: f.total, currency: f.currency, rate }, { counterpartyId: f.customerId }),
      ...credit({ system: "sales" }, subtotalMain.minus(gapMain), usdHeld(subtotalMain.minus(gapMain))),
      ...credit({ system: "bankRateDifference" }, gapMain, usdHeld(gapMain)),
      ...credit({ system: "tax" }, taxMain, usdHeld(taxMain)),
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
    /** DeliveryLine.unitCostMain */
    unitCostMain: Prisma.Decimal | null;
  }[];
};

/** Delivering books cost of goods sold: Dr cogs, Cr stock per line at its movement cost. */
export function deliverSale(f: DeliveryFacts): RuleEntry {
  const lines = f.lines.flatMap((l) => {
    const usd = cents(l.quantity.times(requireCost(l.unitCostMain, "DeliveryLine.unitCostMain")));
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
  /** InvoiceDiscount.amountMain */
  amountMain: Prisma.Decimal | null;
  /** Invoice.currency */
  invoiceCurrency: Currency;
  /** Invoice.exchangeRate */
  invoiceExchangeRate: Prisma.Decimal;
  /** Invoice.usdRate */
  invoiceUsdRate: Prisma.Decimal | null;
};

/** A discount given after issue: Dr salesDiscounts, Cr receivables. */
export function giveDiscount(f: DiscountFacts): RuleEntry {
  const usd = requireMain(f.amountMain, "InvoiceDiscount.amountMain");
  const rate = currencyPerMain(f.invoiceCurrency, f.invoiceExchangeRate, f.invoiceUsdRate);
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
