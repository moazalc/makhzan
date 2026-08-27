import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/modules/settings/service";
import {
  SEQUENCES,
  backfillValue,
  fiscalYear,
  periodKeyFor,
  renderRef,
  type SequenceKey,
  type SequenceRow,
} from "@/lib/sequences";

// ---------------------------------------------------------------------------
// The allocator (spec §4.3). The catalog and its pure rendering live in
// lib/sequences.ts; this is the half that needs a database and the current
// settings, hence server-only.
// ---------------------------------------------------------------------------

/** The catalog defaults, as a SequenceRow. Used when the table row doesn't exist yet. */
function defaults(key: SequenceKey): SequenceRow {
  const def = SEQUENCES[key];
  return {
    prefix: def.prefix,
    padding: def.padding,
    format: def.format,
    resetPeriod: def.resetPeriod,
    nextValue: 1,
    periodKey: null,
  };
}

/**
 * Allocate and CONSUME the next number. Must be called inside a transaction:
 * the counter row is locked for the rest of it, which is what makes concurrent
 * callers serialize instead of colliding.
 *
 * Creates the counter on first use, seeded from `backfillValue`. That is
 * deliberate: it means adding a series to SEQUENCES needs no deploy step, and —
 * more importantly — a database that was never run through seed-sequences.ts
 * still can't reissue a number.
 */
export async function nextRef(
  tx: Prisma.TransactionClient,
  key: SequenceKey,
): Promise<string> {
  const [ref] = await reserveRefs(tx, key, 1);
  return ref;
}

/**
 * Allocate and CONSUME a contiguous block of `count` numbers, in ONE locked
 * round trip. Same contract as `nextRef` — must be called inside a transaction,
 * takes the counter lock for the rest of it.
 *
 * This exists for the spreadsheet import (spec §9.1), which needs two thousand
 * references at once. Calling `nextRef` two thousand times would be two thousand
 * locked SELECT/UPDATE pairs inside a single transaction: correct, and slow
 * enough to turn a two-second commit into a minute-long one.
 *
 * `nextRef` is defined in terms of THIS rather than the reverse, so there is one
 * allocator and not two that can drift apart on period rollover.
 */
export async function reserveRefs(
  tx: Prisma.TransactionClient,
  key: SequenceKey,
  count: number,
): Promise<string[]> {
  if (count <= 0) return [];

  const { fiscalYearStartMonth } = await getSettings();
  const now = new Date();

  // Take the lock. Nothing else in this function may read the row unlocked.
  let locked = await lock(tx, key);
  if (!locked) {
    // First use. Seed from existing documents, then re-take the lock: a
    // concurrent caller may have inserted the row between the two statements,
    // and ON CONFLICT DO NOTHING means the loser simply reads the winner's row.
    const row = defaults(key);
    const year = fiscalYear(now, fiscalYearStartMonth);
    const seeded = {
      ...row,
      nextValue: await backfillValue(tx, key, row, now, year),
      periodKey: periodKeyFor(row.resetPeriod, now, fiscalYearStartMonth),
    };
    await insertIfAbsent(tx, key, seeded);
    locked = await lock(tx, key);
    if (!locked) throw new Error(`sequence ${key} vanished after insert`);
  }

  // Period rollover: a YEARLY series restarts at 1 the first time it is used in
  // a new fiscal year. Done under the same lock, so exactly one caller resets.
  const period = periodKeyFor(locked.resetPeriod, now, fiscalYearStartMonth);
  const rolledOver = period !== null && period !== locked.periodKey;
  const start = rolledOver ? 1 : locked.nextValue;
  const year = fiscalYear(now, fiscalYearStartMonth);

  // One update for the whole block. The lock is held until the transaction
  // ends, so a concurrent caller waits and then starts past `start + count`.
  await tx.documentSequence.update({
    where: { key },
    data: { nextValue: start + count, periodKey: period },
  });

  return Array.from({ length: count }, (_, offset) =>
    renderRef(locked, start + offset, now, year),
  );
}

/**
 * Render what the next number WOULD be, without consuming it. For pre-filling
 * a create form's editable ref field — the old `peekNext*Ref` behaviour.
 *
 * Takes no lock and makes no promise: by the time the form is submitted someone
 * else may have taken that number, and the service allocates for real anyway.
 */
export async function peekRef(key: SequenceKey): Promise<string> {
  const { fiscalYearStartMonth } = await getSettings();
  const now = new Date();

  const stored = await prisma.documentSequence.findUnique({ where: { key } });
  const row: SequenceRow = stored ?? defaults(key);
  const year = fiscalYear(now, fiscalYearStartMonth);
  const period = periodKeyFor(row.resetPeriod, now, fiscalYearStartMonth);

  let value: number;
  if (!stored) {
    value = await backfillValue(prisma, key, row, now, year);
  } else if (period !== null && period !== stored.periodKey) {
    value = 1; // the stored counter belongs to a period that has ended
  } else {
    value = stored.nextValue;
  }

  return renderRef(row, value, now, year);
}

async function lock(
  tx: Prisma.TransactionClient,
  key: SequenceKey,
): Promise<SequenceRow | null> {
  const rows = await tx.$queryRaw<
    {
      prefix: string;
      padding: number;
      format: string;
      resetPeriod: SequenceRow["resetPeriod"];
      nextValue: number;
      periodKey: string | null;
    }[]
  >`
    SELECT "prefix", "padding", "format", "resetPeriod", "nextValue", "periodKey"
    FROM "DocumentSequence"
    WHERE "key" = ${key}
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

async function insertIfAbsent(
  tx: Prisma.TransactionClient,
  key: SequenceKey,
  row: SequenceRow,
): Promise<void> {
  const def = SEQUENCES[key];
  await tx.$executeRaw`
    INSERT INTO "DocumentSequence"
      ("key", "labelEn", "labelAr", "prefix", "padding", "format",
       "nextValue", "resetPeriod", "periodKey", "updatedAt")
    VALUES
      (${key}, ${def.labelEn}, ${def.labelAr}, ${row.prefix}, ${row.padding},
       ${row.format}, ${row.nextValue},
       ${row.resetPeriod}::"SequenceReset", ${row.periodKey}, now())
    ON CONFLICT ("key") DO NOTHING
  `;
}
