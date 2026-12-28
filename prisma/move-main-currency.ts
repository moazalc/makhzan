import "dotenv/config";
import { prisma } from "../lib/prisma";
import { moveToMainCurrency } from "../lib/backfill/main-currency";

// ---------------------------------------------------------------------------
// Move an existing client onto the main currency (lib/backfill/main-currency.ts).
// A dry run by default: the whole move runs, the checks run on its result, and
// everything is rolled back, so what it prints is what `--apply` would save.
// Rehearse on a restored copy first, show the client the exchange difference,
// take a fresh backup, then apply.
//
//   DATABASE_URL=postgresql://… pnpm db:move:main-currency
//   … pnpm db:move:main-currency --rows     (also print every row filled)
//   … pnpm db:move:main-currency --apply
//
// Exit code: 0 checks pass, 1 checks fail, 2 error.
// ---------------------------------------------------------------------------

const SHOWN = 20;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const apply = process.argv.includes("--apply");
  try {
    console.log(`Move to the main currency on ${new URL(url).pathname.replace(/^\//, "")}${apply ? " (apply)" : " (dry run)"}`);
    const r = await moveToMainCurrency(prisma, { apply });

    console.log(`\nRows given a value at the first rate on file:`);
    if (r.filled.length === 0) console.log("  none");
    for (const t of r.filled) {
      console.log(`  ${t.table}: ${t.ids.length}`);
      if (process.argv.includes("--rows")) for (const id of t.ids) console.log(`    ${id}`);
    }
    if (r.stillEmpty.length > 0) {
      console.log("\nSTILL WITHOUT A VALUE (no rate was ever entered):");
      console.table(r.stillEmpty);
    }
    if (r.costs.length > 0) {
      console.log("\nCosts filled from the stock history:");
      console.table(r.costs);
    }

    console.log("\nWhat each account's money is taken to have cost:");
    console.table(
      r.worth.map((w) => ({
        account: `${w.ref} ${w.name}`,
        balance: `${w.balance.toFixed(2)} ${w.currency}`,
        worth: w.worth?.toFixed(2) ?? "NO RATE",
        journal: w.journal?.toFixed(2) ?? "—",
        difference: w.difference?.toFixed(2) ?? "—",
      })),
    );
    console.log(`Exchange gain/loss this posts: ${r.exchangeDifference.toFixed(2)}  (show the client before applying)`);

    console.log(`\nParts still priced in another currency: ${r.toReprice.length} (reprice on Products > Pricing)`);
    if (r.toReprice.length > 0) console.table(r.toReprice.slice(0, SHOWN));
    console.log(`Open sales in another currency: ${r.openSales.length} (move each one before issuing it)`);
    if (r.openSales.length > 0) console.table(r.openSales.slice(0, SHOWN));

    if (!r.booksOn) {
      console.log("\nWARNING: the books are off, so no exchange gain or loss is recorded and that report stays empty.");
      console.log("After applying: pnpm db:seed:ledger, pnpm db:replay:journal --apply, then set journalMode to SHADOW.");
    }

    if (r.changed.length > 0) {
      console.log(`\nCHANGED AND MUST NOT HAVE (${r.changed.length}):`);
      for (const what of r.changed.slice(0, SHOWN)) console.log(`  ${what}`);
    }
    console.log("");
    for (const c of r.checks) {
      console.log(c.ok ? `PASS ${c.key}` : `FAIL ${c.key} (${c.failures.length})  ${c.title}`);
      if (!c.ok) console.table(c.failures.slice(0, SHOWN));
    }
    const passed = r.changed.length === 0 && r.checks.every((c) => c.ok);
    console.log(r.applied ? "applied" : passed ? "ROLLED BACK (dry run)" : "ROLLED BACK (checks failed)");
    process.exitCode = passed ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
