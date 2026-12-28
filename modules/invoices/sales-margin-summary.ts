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
  const measured = rows.filter((r) => r.revenueMain !== null);
  const revenueMain = measured.length === 0 ? null : measured.reduce((sum, r) => sum + cents(r.revenueMain!), 0);
  const costedMain = measured.filter((r) => r.cogsMain !== null);
  const cogsMain = costedMain.length === 0 ? null : costedMain.reduce((sum, r) => sum + cents(r.cogsMain!), 0);
  const costedRevenueMain =
    measured.length === 0 ? null : costedMain.reduce((sum, r) => sum + cents(r.costedRevenueMain!), 0);
  const marginMain = cogsMain === null || costedRevenueMain === null ? null : costedRevenueMain - cogsMain;

  return {
    id: "__total__",
    label: "",
    revenueBase: money(revenue),
    cogsBase: cogs === null ? null : money(cogs),
    marginBase: margin === null ? null : money(margin),
    marginPct: pct(margin, costedRevenue),
    costedRevenueBase: money(costedRevenue),
    revenueMain: revenueMain === null ? null : money(revenueMain),
    cogsMain: cogsMain === null ? null : money(cogsMain),
    marginMain: marginMain === null ? null : money(marginMain),
    marginPctMain: costedRevenueMain === null ? null : pct(marginMain, costedRevenueMain),
    costedRevenueMain: costedRevenueMain === null ? null : money(costedRevenueMain),
    quantity: String(rows.reduce((sum, r) => sum + milli(r.quantity), 0) / 1000),
    documents: rows.reduce((sum, r) => sum + r.documents, 0),
    uncostedLines: rows.reduce((sum, r) => sum + r.uncostedLines, 0),
  };
}
