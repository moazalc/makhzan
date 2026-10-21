import "server-only";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/modules/settings/service";
import { getReport } from "./registry";
import { parseReportParams } from "./engine";
import type { AnyReport, ReportParams, ReportResult } from "./types";

// ---------------------------------------------------------------------------
// The printable form of any report.
//
// Calls the SAME `run` the screen calls, from the same URL — so the sheet in
// somebody's hand is the sheet they were looking at. That equivalence is the
// whole point of the print route, and a second query shaped like the first is
// how it quietly stops being true.
// ---------------------------------------------------------------------------

export type PrintableReport = {
  report: AnyReport;
  params: ReportParams<Record<string, unknown>>;
  result: ReportResult<unknown>;
  org: Awaited<ReturnType<typeof loadOrg>>;
  generatedAt: Date;
};

const loadOrg = () => prisma.organization.findUnique({ where: { id: "org" } });

export async function getPrintableReport(
  key: string,
  raw: Record<string, string | string[] | undefined>,
): Promise<PrintableReport | null> {
  const report = getReport(key);
  if (!report) return null;

  const settings = await getSettings();
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const entry of Array.isArray(value) ? value : [value]) search.append(name, entry);
  }

  const params = parseReportParams(
    report,
    search,
    {
      fiscalYearStartMonth: settings.fiscalYearStartMonth,
      timezone: settings.timezone,
      weekStartDay: settings.weekStartDay,
      baseCurrency: settings.baseCurrency,
    },
    new Date(),
  );

  const [result, org] = await Promise.all([report.run(params), loadOrg()]);

  return {
    report,
    params: params as ReportParams<Record<string, unknown>>,
    result,
    org,
    // A report is only true at an instant, and a copy found on a desk a
    // fortnight later has to say so.
    generatedAt: new Date(),
  };
}
