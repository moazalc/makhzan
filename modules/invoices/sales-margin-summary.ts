// TYPE-ONLY: ./reports is server-only; this module is read by the client-safe
// report catalogue.
import type { SalesMarginRow } from "./reports";

// ---------------------------------------------------------------------------
// The sales & margin totals row, from any set of rows.
//
// The query computes the period's totals itself; this recomputes them from a
// SUBSET — the rows left after the table's search box — so the footer and the
// cards never describe rows the reader has filtered away.
//
// The same rules as the query's own totals:
//   * summed from the rows, never averaged across them — averaging a 10-dinar
//     sale's margin with a 10,000-dinar sale's shows a margin nobody earned;
//   * margin over the COSTED revenue only (R3), blank only when no row has a
//     known cost at all.
//
// Client-safe, so no Prisma Decimal: amounts are summed as integer hundredths
// (and quantities as thousandths), which is exact at the 2 dp the rows carry.
// ---------------------------------------------------------------------------

const cents = (value: string) => Math.round(Number(value) * 100);
const milli = (value: string) => Math.round(Number(value) * 1000);
// Spelled the way the query spells a Decimal: no trailing zeros ("603.7").
const money = (c: number) => String(c / 100);
// Margin over the costed revenue; undefined at zero revenue.
const pct = (margin: number | null, revenue: number) =>
  margin === null || revenue === 0 ? null : String(Math.round((margin / revenue) * 10_000) / 100);

export function summarizeSalesMargin(rows: SalesMarginRow[]): SalesMarginRow | null {
  if (rows.length === 0) return null;

  const revenue = rows.reduce((sum, r) => sum + cents(r.revenueBase), 0);
  const costed = rows.filter((r) => r.cogsBase !== null);
  const cogs = costed.length === 0 ? null : costed.reduce((sum, r) => sum + cents(r.cogsBase!), 0);
  const costedRevenue = costed.reduce((sum, r) => sum + cents(r.costedRevenueBase), 0);
  const margin = cogs === null ? null : costedRevenue - cogs;

  // The same rules in dollars, over the MEASURED rows only (a row with no
  // dollar rate behind it has a null revenue); unknown when none is measured.
  const measured = rows.filter((r) => r.revenueUsd !== null);
  const revenueUsd = measured.length === 0 ? null : measured.reduce((sum, r) => sum + cents(r.revenueUsd!), 0);
  const costedUsd = measured.filter((r) => r.cogsUsd !== null);
  const cogsUsd = costedUsd.length === 0 ? null : costedUsd.reduce((sum, r) => sum + cents(r.cogsUsd!), 0);
  const costedRevenueUsd =
    measured.length === 0 ? null : costedUsd.reduce((sum, r) => sum + cents(r.costedRevenueUsd!), 0);
  const marginUsd = cogsUsd === null || costedRevenueUsd === null ? null : costedRevenueUsd - cogsUsd;

  return {
    id: "__total__",
    label: "",
    revenueBase: money(revenue),
    cogsBase: cogs === null ? null : money(cogs),
    marginBase: margin === null ? null : money(margin),
    marginPct: pct(margin, costedRevenue),
    costedRevenueBase: money(costedRevenue),
    revenueUsd: revenueUsd === null ? null : money(revenueUsd),
    cogsUsd: cogsUsd === null ? null : money(cogsUsd),
    marginUsd: marginUsd === null ? null : money(marginUsd),
    marginPctUsd: costedRevenueUsd === null ? null : pct(marginUsd, costedRevenueUsd),
    costedRevenueUsd: costedRevenueUsd === null ? null : money(costedRevenueUsd),
    quantity: String(rows.reduce((sum, r) => sum + milli(r.quantity), 0) / 1000),
    documents: rows.reduce((sum, r) => sum + r.documents, 0),
    uncostedLines: rows.reduce((sum, r) => sum + r.uncostedLines, 0),
  };
}
