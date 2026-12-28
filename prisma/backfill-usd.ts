import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { backfillMain } from "../lib/backfill/usd";

// ---------------------------------------------------------------------------
// Fill the USD measurement columns on rows written before they existed (books
// Phase 1a). A dry run by default: the whole backfill runs, the USD checks run
// on its result, and everything is rolled back — so what it prints is what
// `--apply` would commit. With `--apply` it commits, but only if every check
// passes; a failing check rolls it back either way (books spec, "Release
// safety"). Never overwrites a value already set.
//
//   DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:backfill:usd
//   … pnpm db:backfill:usd --apply
//
// Exit code: 0 checks pass, 1 checks fail, 2 error.
// ---------------------------------------------------------------------------

const SHOWN = 20;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const apply = process.argv.includes("--apply");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    console.log(`USD backfill on ${new URL(url).pathname.replace(/^\//, "")}${apply ? " (apply)" : " (dry run)"}`);
    const report = await backfillMain(prisma, { apply });

    console.table(report.tables.map(({ ids: _, ...t }) => t));
    if (report.expenseRatesUnparsed.length > 0) {
      console.log(`Expense payments whose rate could not be read back (left unset):`);
      console.table(report.expenseRatesUnparsed);
    }
    for (const r of report.checks) {
      console.log(r.ok ? `PASS ${r.key}` : `FAIL ${r.key} (${r.failures.length})  ${r.title}`);
      if (!r.ok) {
        console.table(r.failures.slice(0, SHOWN));
        if (r.failures.length > SHOWN) console.log(`  … and ${r.failures.length - SHOWN} more`);
      }
    }

    const passed = report.checks.every((r) => r.ok);
    console.log(
      report.applied ? "applied" : passed ? "ROLLED BACK (dry run)" : "ROLLED BACK (checks failed)",
    );
    process.exitCode = passed ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
