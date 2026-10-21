import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { productDupeKeys } from "../modules/products/dedupe";

// ---------------------------------------------------------------------------
// One-off: replace placeholder Arabic product names ("1") with the English name.
//
// The product form used to require the Arabic name specifically, so parts that
// only had an English description were saved with "1" (or another bare number)
// typed into the Arabic box — and "1" is what every product list showed. The
// form now accepts either name (modules/products/schema.ts); this cleans up the
// rows written before that.
//
// Touches only rows whose Arabic name is nothing but digits AND that have an
// English name to put there instead. `dupeKeys` is recomputed, because the
// name is one of the keys duplicate detection compares.
//
// Dry run by default — prints what it would change. Idempotent.
//
//   pnpm db:fix:product-names            # show what would change
//   pnpm db:fix:product-names --apply    # change it
// ---------------------------------------------------------------------------

const apply = process.argv.includes("--apply");

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  const rows = await prisma.product.findMany({
    where: { labelEn: { not: null } },
    select: {
      id: true,
      ref: true,
      label: true,
      labelEn: true,
      oemNumber: true,
      alternativeNumber: true,
      barcode: true,
    },
    orderBy: { ref: "asc" },
  });
  const placeholders = rows.filter((r) => /^\s*\d+\s*$/.test(r.label) && r.labelEn?.trim());

  for (const row of placeholders) {
    const label = row.labelEn!.trim();
    console.log(`${row.ref}  "${row.label}" → "${label}"`);
    if (!apply) continue;
    await prisma.product.update({
      where: { id: row.id },
      data: { label, dupeKeys: productDupeKeys({ ...row, label }) },
    });
  }

  console.log(
    `${placeholders.length} product(s) ${apply ? "updated" : "would be updated — re-run with --apply"}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
