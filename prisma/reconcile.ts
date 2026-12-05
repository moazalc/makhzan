import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { runChecks } from "../lib/reconcile/run";
import type { CheckResult } from "../lib/reconcile/types";

// ---------------------------------------------------------------------------
// Do the ledgers agree? Runs every check in lib/reconcile against whatever
// DATABASE_URL points at and exits 1 if any fails, so a backfill or replay can
// be gated on it (books spec, "Release safety"). Read-only.
//
//   DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:reconcile
//
// --journal runs the journal checks instead (books 2d, the nightly check), and
// --record also saves the run for the dashboard badge; with the journal mode
// OFF it records nothing. Those load the posting code, which is why the
// package script runs under `--conditions=react-server`.
// ---------------------------------------------------------------------------

const SHOWN = 20;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const journal = process.argv.includes("--journal");
  const record = process.argv.includes("--record");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    console.log(`reconciling ${new URL(url).pathname.replace(/^\//, "")}${journal ? " (journal)" : ""}`);
    let results: CheckResult[];
    if (journal) {
      const { JOURNAL_CHECKS, recordJournalCheck } = await import("../lib/reconcile/journal");
      const settings = await prisma.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
      if (record && (settings?.journalMode ?? "OFF") === "OFF") {
        console.log("journal mode is OFF: nothing checked, nothing recorded");
        return;
      }
      results = record ? (await recordJournalCheck(prisma)).results : await runChecks(prisma, JOURNAL_CHECKS);
    } else {
      results = await runChecks(prisma);
    }
    for (const r of results) {
      console.log(r.ok ? `PASS ${r.key}` : `FAIL ${r.key} (${r.failures.length})  ${r.title}`);
      if (!r.ok) {
        console.table(r.failures.slice(0, SHOWN));
        if (r.failures.length > SHOWN) console.log(`  … and ${r.failures.length - SHOWN} more`);
      }
    }
    process.exitCode = results.every((r) => r.ok) ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
