import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import {
  SEQUENCES,
  SEQUENCE_KEYS,
  backfillValue,
  fiscalYear,
  periodKeyFor,
  renderRef,
  type SequenceRow,
} from "../lib/sequences";

// Reflects the SEQUENCES catalog in lib/sequences.ts into the DocumentSequence
// table, the way seed-rbac.ts does for permissions — with one crucial extra
// step: a NEW counter is seeded from the documents that already exist, not
// from 1.
//
// That backfill reproduces the old max(ref)+1 read exactly, so the first number
// this system issues is the number the pre-Phase-2 code would have issued. No
// ref is ever reissued.
//
// Idempotent, and deliberately CONSERVATIVE: an existing row is never rewound
// and its admin-edited prefix/padding/format are never overwritten. Re-running
// this only fills in series that don't have a counter yet.

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  const settings = await prisma.appSettings.findUnique({ where: { id: "app" } });
  const fiscalStart = settings?.fiscalYearStartMonth ?? 1;
  const now = new Date();

  let created = 0;
  let kept = 0;

  for (const key of SEQUENCE_KEYS) {
    const def = SEQUENCES[key];
    const existing = await prisma.documentSequence.findUnique({ where: { key } });

    if (existing) {
      kept++;
      console.log(
        `  = ${key.padEnd(22)} kept at ${existing.nextValue} (${existing.prefix})`,
      );
      continue;
    }

    const row: SequenceRow = {
      prefix: def.prefix,
      padding: def.padding,
      format: def.format,
      resetPeriod: def.resetPeriod,
      nextValue: 1,
      periodKey: null,
    };
    const year = fiscalYear(now, fiscalStart);
    const nextValue = await backfillValue(prisma, key, row, now, year);
    const periodKey = periodKeyFor(def.resetPeriod, now, fiscalStart);

    await prisma.documentSequence.create({
      data: {
        key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        prefix: def.prefix,
        padding: def.padding,
        format: def.format,
        resetPeriod: def.resetPeriod,
        nextValue,
        periodKey,
      },
    });
    created++;

    // Print what the next document will actually be called — this is the line
    // to eyeball against the real data before trusting the migration.
    const preview = renderRef({ ...row, nextValue }, nextValue, now, year);
    console.log(
      `  + ${key.padEnd(22)} next = ${nextValue} → ${preview}`,
    );
  }

  console.log(`\nSeeded ${created} sequence(s); left ${kept} untouched.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
