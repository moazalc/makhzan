import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { partyDupeKeys } from "../modules/third-parties/dedupe";
import { productDupeKeys } from "../modules/products/dedupe";

// ---------------------------------------------------------------------------
// Backfill for `ThirdParty.dupeKeys` / `Product.dupeKeys`.
//
// The migration that added the columns left them empty, because the keys are
// computed by TypeScript (Arabic orthography folding, the last-nine-digits
// phone rule) and none of that can be expressed in the migration's SQL.
// Until this has run, duplicate detection sees only rows created SINCE the
// migration — which is the worst possible failure mode, because the feature
// appears to work while being blind to the entire existing address book.
//
// Idempotent and safe to re-run: it recomputes every row from its current
// fields and writes the result, so running it twice is the same as running it
// once. Re-run it after changing anything in lib/dupe-keys.ts or either
// module's dedupe.ts — old rows keep keys built by the OLD rules otherwise,
// and a key that no longer matches what the new rules produce is invisible.
//
//   pnpm db:backfill:dupe-keys
// ---------------------------------------------------------------------------

const BATCH = 500;

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function backfillParties(): Promise<number> {
  let done = 0;
  let cursor: string | undefined;

  for (;;) {
    const rows = await prisma.thirdParty.findMany({
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: "asc" },
      select: { id: true, name: true, phone: true, mobile: true, email: true },
    });
    if (rows.length === 0) break;

    // Sequential rather than Promise.all: this runs against a live database on
    // a small box, and a burst of 500 concurrent updates is a worse neighbour
    // than a backfill that takes a minute longer.
    for (const row of rows) {
      await prisma.thirdParty.update({
        where: { id: row.id },
        data: { dupeKeys: partyDupeKeys(row) },
      });
    }

    done += rows.length;
    cursor = rows[rows.length - 1].id;
    process.stdout.write(`  third parties: ${done}\r`);
  }
  return done;
}

async function backfillProducts(): Promise<number> {
  let done = 0;
  let cursor: string | undefined;

  for (;;) {
    const rows = await prisma.product.findMany({
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: "asc" },
      select: {
        id: true,
        label: true,
        labelEn: true,
        oemNumber: true,
        alternativeNumber: true,
        barcode: true,
      },
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      await prisma.product.update({
        where: { id: row.id },
        data: { dupeKeys: productDupeKeys(row) },
      });
    }

    done += rows.length;
    cursor = rows[rows.length - 1].id;
    process.stdout.write(`  products: ${done}\r`);
  }
  return done;
}

async function main() {
  console.log("Backfilling duplicate-detection keys…");
  const parties = await backfillParties();
  console.log(`  third parties: ${parties} keyed`);
  const products = await backfillProducts();
  console.log(`  products: ${products} keyed`);
  console.log("Done.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
