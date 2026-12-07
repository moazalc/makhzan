import "dotenv/config";
import { prisma } from "../lib/prisma";
import { replayJournal } from "../lib/ledger/replay";
import { JOURNAL_CHECKS } from "../lib/reconcile/journal";

// ---------------------------------------------------------------------------
// Replay history into the journal (books 2d). A dry run by default: every past
// source is posted through the same rules live posting uses, the journal
// checks run on the result, and everything is rolled back, so what it prints
// is what --apply would commit. With --apply it commits only if every journal
// check passes. Rerunnable: posted sources are skipped, open failures retried.
//
//   DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:replay:journal
//   … pnpm db:replay:journal --apply
//
// Runs under `tsx --conditions=react-server` (see package.json): the posting
// code imports server-only modules. Exit code: 0 pass, 1 checks fail, 2 error.
// ---------------------------------------------------------------------------

const SHOWN = 20;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const apply = process.argv.includes("--apply");
  try {
    console.log(`Journal replay on ${new URL(url).pathname.replace(/^\//, "")}${apply ? " (apply)" : " (dry run)"}`);
    const report = await replayJournal(prisma, { apply, checks: JOURNAL_CHECKS });

    console.table(
      Object.fromEntries(
        Object.entries(report.bySource).map(([k, t]) => [k, { ...t, failedByCode: JSON.stringify(t.failedByCode) }]),
      ),
    );
    console.log("totals", report.totals);
    console.log("counts", report.counts);
    if (report.failed.length > 0) {
      console.log(`Failed sources (${report.failed.length}):`);
      console.table(report.failed.slice(0, SHOWN));
    }
    if (report.fills.length > 0) {
      const byKind: Record<string, number> = {};
      for (const f of report.fills) byKind[`${f.kind}: ${f.what.split(" ")[0]}`] = (byKind[`${f.kind}: ${f.what.split(" ")[0]}`] ?? 0) + 1;
      console.log(`Filled figures (${report.fills.length}):`);
      console.table(byKind);
      console.table(report.fills.slice(0, SHOWN));
    }
    for (const r of report.checks) {
      console.log(r.ok ? `PASS ${r.key}` : `FAIL ${r.key} (${r.failures.length})  ${r.title}`);
      if (!r.ok) console.table(r.failures.slice(0, SHOWN));
    }
    const passed = report.checks.every((r) => r.ok);
    console.log(report.applied ? "applied" : passed ? "ROLLED BACK (dry run)" : "ROLLED BACK (checks failed)");
    process.exitCode = passed ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
