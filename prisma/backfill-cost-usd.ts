import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { backfillCostMain } from "../lib/backfill/cost-usd";

// ---------------------------------------------------------------------------
// Fill the USD cost columns on rows written before they existed (books Phase
// 1b), from a replay of the stock ledger. Run the 1a backfill first: this one
// refuses to start while a 1a USD check fails. A dry run by default: the whole
// backfill runs, the checks run on its result, and everything is rolled back — so what it prints is what
// `--apply` would commit. With `--apply` it commits, but only if every check
// passes; a failing check rolls it back either way (books spec, "Release
// safety"). Never overwrites a value already set. The review list (products
// whose typed and replayed costs are more than 10% apart) is information only.
//
//   DATABASE_URL=postgresql://makhzan:staging@127.0.0.1:5434/makhzan_staging pnpm db:backfill:cost-usd
//   … pnpm db:backfill:cost-usd --apply
//
// Exit code: 0 checks pass, 1 checks fail or refused, 2 error.
// ---------------------------------------------------------------------------

const SHOWN = 20;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const apply = process.argv.includes("--apply");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    console.log(`USD cost backfill on ${new URL(url).pathname.replace(/^\//, "")}${apply ? " (apply)" : " (dry run)"}`);
    const report = await backfillCostMain(prisma, { apply });

    if (report.refused) console.log("REFUSED: the 1a USD checks fail. Nothing was written.");
    console.table(
      Object.entries(report.columns).map(([column, c]) => ({
        column: column === "Product.costPriceMain" ? `${column} (includes BACKFILL hand rows)` : column,
        ...c,
      })),
    );
    if (report.receiptRatesSkipped.length > 0) {
      console.log("Receipts whose exchangeRate is not their invoice's (rates left unset, costed from the invoice):");
      console.table(report.receiptRatesSkipped);
    }
    console.log(`BACKFILL hand rows written: ${report.backfillHandRows}`);
    for (const r of report.checks) {
      console.log(r.ok ? `PASS ${r.key}` : `FAIL ${r.key} (${r.failures.length})  ${r.title}`);
      if (!r.ok) {
        console.table(r.failures.slice(0, SHOWN));
        if (r.failures.length > SHOWN) console.log(`  … and ${r.failures.length - SHOWN} more`);
      }
    }

    console.log(`Review: ${report.review.length} product(s) more than 10% apart (information only)`);
    if (report.review.length > 0) console.table(report.review);

    const passed = !report.refused && report.checks.every((r) => r.ok);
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
