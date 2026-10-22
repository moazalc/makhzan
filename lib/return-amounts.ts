// A return line's amount, previewed in the browser exactly as the books will
// record it. Mirrors `lineAmounts` in modules/invoices/service.ts step for step:
//
//   net = qty × price × (1 − line discount%) × (1 − document discount%), to cents
//   tax = net × tax%, to cents
//
// It lives here, not in the service, because the service is server-only and
// works in Prisma Decimals. The preview used to skip the document discount and
// promise more than the server then booked.

/** Half-up to cents, like Decimal's `toDecimalPlaces(2)`. The `e2` shift keeps
 *  0.165 from being read as 0.16499… on the way. */
export function toCents(value: number): number {
  return Number(`${Math.round(Number(`${value}e2`))}e-2`);
}

export function returnLineTotal(
  quantity: number,
  unitPrice: string,
  discountPct: string,
  taxRate: string,
  docDiscountPct: string,
): number {
  const net = toCents(
    quantity *
      Number(unitPrice) *
      (1 - Number(discountPct) / 100) *
      (1 - Number(docDiscountPct) / 100),
  );
  const tax = toCents(net * (Number(taxRate) / 100));
  return toCents(net + tax);
}
