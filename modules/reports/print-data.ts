import "server-only";
import { prisma } from "@/lib/prisma";
import { getReport } from "./registry";
import { resolveReport, runReport, toSearch } from "./resolve";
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

  const { params } = await resolveReport(report, toSearch(raw));

  const [result, org] = await Promise.all([runReport(report, params), loadOrg()]);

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
