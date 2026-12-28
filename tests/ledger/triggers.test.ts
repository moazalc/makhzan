import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";

// ---------------------------------------------------------------------------
// The journal's rules live in Postgres triggers, so these tests bypass every
// service (postJournal doesn't exist yet) and write rows directly. What matters
// is that the DATABASE refuses, whatever code is on the other end.
// ---------------------------------------------------------------------------

type Line = { account: "A" | "B"; debit?: string; credit?: string };

let A: string;
let B: string;
let seq = 0;

async function rawEntry(
  status: "POSTED" | "PENDING_APPROVAL" | "REJECTED",
  period: string,
  date: string,
  lines: Line[],
) {
  return create(prisma, status, period, date, lines);
}

// A deferred trigger fires at COMMIT. Prisma's implicit (nested-write)
// transaction loses the Postgres message on a commit failure, so tests that
// assert on JOURNAL_UNBALANCED run inside an explicit $transaction.
const create = (
  db: Pick<typeof prisma, "journalEntry">,
  status: "POSTED" | "PENDING_APPROVAL" | "REJECTED",
  period: string,
  date: string,
  lines: Line[],
) =>
  db.journalEntry.create({
    data: {
      number: `JE-${++seq}`,
      date: new Date(date),
      period,
      kind: "MANUAL",
      status,
      lineCount: lines.length,
      lines: {
        create: lines.map((l) => ({
          accountId: l.account === "A" ? A : B,
          debitMain: l.debit ?? "0",
          creditMain: l.credit ?? "0",
          amount: l.debit ?? l.credit ?? "0",
          currency: "USD" as const,
          rate: "1",
        })),
      },
    },
  });

const balanced: Line[] = [
  { account: "A", debit: "10.00" },
  { account: "B", credit: "10.00" },
];
const posted = (lines = balanced) =>
  rawEntry("POSTED", "2026-10", "2026-10-15T10:00:00Z", lines);

describe("journal database rules", () => {
  beforeEach(async () => {
    await resetDb();
    seq = 0;
    A = (
      await prisma.ledgerAccount.create({
        data: { code: "1000", name: "A", type: "ASSET", systemKey: "A" },
      })
    ).id;
    B = (
      await prisma.ledgerAccount.create({
        data: { code: "2000", name: "B", type: "LIABILITY", systemKey: "B" },
      })
    ).id;
  });

  it("a balanced posted entry commits", async () => {
    await posted();
    expect(await prisma.journalEntry.count()).toBe(1);
  });

  it("an unbalanced posted entry is refused at commit", async () => {
    await expect(
      prisma.$transaction((tx) =>
        tx.journalEntry.create({
          data: {
            number: "JE-X",
            date: new Date("2026-10-15T10:00:00Z"),
            period: "2026-10",
            kind: "MANUAL",
            lineCount: 2,
            lines: {
              create: [
                {
                  accountId: A,
                  debitMain: "10.00",
                  amount: "10.00",
                  currency: "USD",
                  rate: "1",
                },
                {
                  accountId: B,
                  creditMain: "9.00",
                  amount: "9.00",
                  currency: "USD",
                  rate: "1",
                },
              ],
            },
          },
        }),
      ),
    ).rejects.toThrow(/JOURNAL_UNBALANCED/);
    expect(await prisma.journalEntry.count()).toBe(0);
  });

  it("a posted entry with one line is refused", async () => {
    await expect(
      prisma.$transaction((tx) =>
        create(tx, "POSTED", "2026-10", "2026-10-15T10:00:00Z", [
          { account: "A", debit: "10.00" },
        ]),
      ),
    ).rejects.toThrow(/JOURNAL_UNBALANCED/);
  });

  it("a posted entry cannot be updated", async () => {
    const e = await posted();
    await expect(
      prisma.journalEntry.update({
        where: { id: e.id },
        data: { reason: "x" },
      }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
  });

  it("a posted line cannot be updated or deleted", async () => {
    const e = await posted();
    const line = await prisma.journalLine.findFirstOrThrow({
      where: { entryId: e.id },
    });
    await expect(
      prisma.journalLine.update({
        where: { id: line.id },
        data: { currency: "LYD" },
      }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
    await expect(
      prisma.journalLine.delete({ where: { id: line.id } }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
  });

  it("a posted entry cannot be deleted", async () => {
    const e = await posted();
    await expect(
      prisma.journalEntry.delete({ where: { id: e.id } }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
  });

  it("a pending entry can be edited", async () => {
    const e = await rawEntry(
      "PENDING_APPROVAL",
      "2026-10",
      "2026-10-15T10:00:00Z",
      balanced,
    );
    const u = await prisma.journalEntry.update({
      where: { id: e.id },
      data: { reason: "edited" },
    });
    expect(u.reason).toBe("edited");
  });

  it("a line with both sides set is refused", async () => {
    await expect(
      posted([
        { account: "A", debit: "10.00", credit: "10.00" },
        { account: "B", credit: "10.00" },
      ]),
    ).rejects.toThrow(/JournalLine_one_side_check/);
  });

  it("a negative line is refused", async () => {
    await expect(
      posted([
        { account: "A", debit: "-1" },
        { account: "B", credit: "1" },
      ]),
    ).rejects.toThrow(/JournalLine_nonnegative_check/);
  });

  it("the trigger refuses a posted entry in a closed period", async () => {
    await prisma.accountingPeriod.create({
      data: { period: "2026-10", closedAt: new Date() },
    });
    await expect(posted()).rejects.toThrow(/JOURNAL_PERIOD_CLOSED/);
  });

  it("an open period row does not block", async () => {
    await prisma.accountingPeriod.create({
      data: { period: "2026-10", closedAt: null },
    });
    await posted();
    expect(await prisma.journalEntry.count()).toBe(1);
  });

  it("a period that does not match the date is refused", async () => {
    // 23:30 UTC on 31 Oct is already 1 Nov in Tripoli (UTC+2).
    await expect(
      rawEntry("POSTED", "2026-10", "2026-10-31T23:30:00Z", balanced),
    ).rejects.toThrow(/JOURNAL_PERIOD_MISMATCH/);
  });

  it("resetDb empties posted journal rows and does not leave the purge on", async () => {
    await posted();
    await resetDb();
    expect(await prisma.journalEntry.count()).toBe(0);

    A = (
      await prisma.ledgerAccount.create({
        data: { code: "1000", name: "A", type: "ASSET", systemKey: "A" },
      })
    ).id;
    B = (
      await prisma.ledgerAccount.create({
        data: { code: "2000", name: "B", type: "LIABILITY", systemKey: "B" },
      })
    ).id;
    const e = await posted();
    await expect(
      prisma.journalEntry.delete({ where: { id: e.id } }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
  });

  it("TRUNCATE on the journal is refused", async () => {
    await posted();
    await expect(
      prisma.$executeRawUnsafe('TRUNCATE "JournalLine", "JournalEntry"'),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
    expect(await prisma.journalEntry.count()).toBe(1);
  });

  it("TRUNCATE is allowed inside the purge", async () => {
    await posted();
    await prisma.$executeRawUnsafe(
      `BEGIN; SET LOCAL makhzan.ledger_purge = 'on'; TRUNCATE "JournalLine", "JournalEntry"; COMMIT`,
    );
    expect(await prisma.journalEntry.count()).toBe(0);
    expect(await prisma.journalLine.count()).toBe(0);
  });

  it("a line cannot be moved into a posted entry", async () => {
    const target = await posted();
    const pending = await rawEntry("PENDING_APPROVAL", "2026-10", "2026-10-15T10:00:00Z", balanced);
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: pending.id } });
    await expect(
      prisma.journalLine.update({ where: { id: line.id }, data: { entryId: target.id } }),
    ).rejects.toThrow(/JOURNAL_IMMUTABLE/);
  });

  it("lines cannot be appended to a posted entry", async () => {
    const e = await posted();
    await expect(
      prisma.$transaction(async (tx) => {
        for (const side of [{ debitMain: "5.00", accountId: A }, { creditMain: "5.00", accountId: B }]) {
          await tx.journalLine.create({
            data: { entryId: e.id, amount: "5.00", currency: "USD", rate: "1", ...side },
          });
        }
      }),
    ).rejects.toThrow(/JOURNAL_UNBALANCED/);
    expect(await prisma.journalLine.count({ where: { entryId: e.id } })).toBe(2);
  });

  it("a posted entry whose lineCount does not match its lines is refused", async () => {
    await expect(
      prisma.$transaction((tx) =>
        tx.journalEntry.create({
          data: {
            number: "JE-LC",
            date: new Date("2026-10-15T10:00:00Z"),
            period: "2026-10",
            kind: "MANUAL",
            lineCount: 3,
            lines: {
              create: [
                { accountId: A, debitMain: "10.00", amount: "10.00", currency: "USD", rate: "1" },
                { accountId: B, creditMain: "10.00", amount: "10.00", currency: "USD", rate: "1" },
              ],
            },
          },
        }),
      ),
    ).rejects.toThrow(/JOURNAL_UNBALANCED/);
  });

  it("SET CONSTRAINTS IMMEDIATE surfaces a refusal at that statement, inside a savepoint, not at commit", async () => {
    let refusedAt: "statement" | "commit" | null = null;
    await prisma.$transaction(async (tx) => {
      await create(tx, "POSTED", "2026-10", "2026-10-15T10:00:00Z", balanced); // other work, must survive
      await tx.$executeRawUnsafe("SAVEPOINT s");
      await tx.journalEntry.create({
        data: {
          number: "JE-BAD",
          date: new Date("2026-10-15T10:00:00Z"),
          period: "2026-10",
          kind: "MANUAL",
          lineCount: 2,
          lines: {
            create: [
              { accountId: A, debitMain: "10.00", amount: "10.00", currency: "USD", rate: "1" },
              { accountId: B, creditMain: "9.00", amount: "9.00", currency: "USD", rate: "1" },
            ],
          },
        },
      });
      try {
        // Same sequence postJournal runs after its create.
        await tx.$executeRawUnsafe("SET CONSTRAINTS journal_entry_balance, journal_line_balance IMMEDIATE");
        refusedAt = "commit";
      } catch {
        refusedAt = "statement";
        // The failed statement aborted the transaction; the savepoint recovers it.
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT s");
        await tx.$executeRawUnsafe("SET CONSTRAINTS journal_entry_balance, journal_line_balance DEFERRED");
      }
    });
    // The error came from the statement (inside the transaction), and the
    // outer transaction still committed the good entry.
    expect(refusedAt).toBe("statement");
    expect(await prisma.journalEntry.count()).toBe(1);
    expect(await prisma.journalEntry.count({ where: { number: "JE-BAD" } })).toBe(0);
  });
});
