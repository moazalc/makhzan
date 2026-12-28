import "server-only";
import { CATALOGUE, type ReportKey } from "./catalogue";
import { runSalesMargin, salesMarginFilters } from "@/modules/invoices/reports";
import { runAging } from "@/modules/invoices/aging-report";
import { runExchange } from "@/modules/books/exchange-report";
import { runInventory } from "@/modules/warehouses/reports";
import type { AnyReport, ReportParams, ReportRunner } from "./types";
import type { FilterDef } from "@/components/data-table/filter-types";

// ---------------------------------------------------------------------------
// The other half of a report: the query that produces its numbers.
//
// Separate from ./catalogue.ts because a report's metadata has to reach the
// CLIENT bundle — the sidebar and topbar are Client Components and read the
// catalogue through lib/navigation — while `run` reaches into a `server-only`
// service. Keeping them in one object drags Prisma into the topbar and fails
// the build.
//
// The split is only safe because it cannot drift: this map is keyed by
// ReportKey, so TypeScript refuses a runner for a report that does not exist
// and refuses to omit one for a report that does. tests/reports/registry.test.ts
// asserts the same thing at runtime, which also catches a runner wired to the
// wrong report.
//
// Each `run` lives in the module that OWNS the data — invoices, warehouses,
// banking — and is imported here. modules/reports/ owns the engine, and must
// never become a second place where invoice semantics are decided.
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- the map is heterogeneous
   by construction; each entry's types are checked at its own definition. */
const RUNNERS: Record<ReportKey, ReportRunner<any, any>> = {
  "sales-margin": runSalesMargin,
  "exchange-gain-loss": runExchange,
  "receivables-aging": runAging,
  "inventory-valuation": runInventory,
};

/**
 * Filters whose options come from the data (which customers bought this
 * period). Server-only for the same reason `run` is; a report with static
 * filters declares them in the catalogue instead.
 */
const FILTERS: Partial<Record<ReportKey, (params: ReportParams<any>) => Promise<FilterDef[]>>> = {
  "sales-margin": salesMarginFilters,
};

export function getReportFilters(key: string) {
  return FILTERS[key as ReportKey] ?? null;
}

const ALL: AnyReport[] = Object.values(CATALOGUE).map((meta) => ({
  ...(meta as AnyReport),
  run: RUNNERS[meta.key as ReportKey],
}));

export function getReport(key: string): AnyReport | null {
  return ALL.find((report) => report.key === key) ?? null;
}

export const allRunnableReports = (): AnyReport[] => ALL;

export { visibleReports, allReports, CATALOGUE } from "./catalogue";
export type { ReportKey };
