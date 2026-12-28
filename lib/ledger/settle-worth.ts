import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { MEASURE_CURRENCY } from "@/lib/measure";
import { perMainRateOn } from "@/lib/fx";
import { worthInMain } from "@/lib/main-money";
import { cashAccountId, systemAccountId } from "./accounts";
import { postJournal } from "./post";
import { HELD_SQL } from "./sql";

// ---------------------------------------------------------------------------
// Starting book worth on accounts that have history from before it (moving an
// existing client, main currency design). Each such account's money is taken at
// the latest rate, and where the journal carries it at another figure one entry
// per account brings the journal to it, against exchange gain/loss. From then
// on both sides move together (cash-worth.ts).
//
// Once per account, ever: an account whose movements all carry a book worth, or
// that was settled already, is left alone. If its figures still disagree that
// is a fault for the nightly check to report, not one to paper over here.
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

export type SettledWorth = {
  accountId: string;
  ref: string;
  name: string;
  currency: Currency;
  balance: Prisma.Decimal;
  /** Null when no rate says what the account holds; it is then left unset. */
  worth: Prisma.Decimal | null;
  /** What the journal carried it at. Null when there is no journal to compare with. */
  journal: Prisma.Decimal | null;
  /** Posted to exchange gain/loss: + a gain, − a loss. */
  difference: Prisma.Decimal | null;
};

export async function settleBookWorth(
  tx: Tx,
  opts: { journal: boolean; userId?: string | null },
): Promise<SettledWorth[]> {
  const accounts = await tx.bankAccount.findMany({
    where: { OR: [{ bookWorthMain: null }, { transactions: { some: { bookWorthDeltaMain: null } } }] },
    orderBy: { ref: "asc" },
    select: { id: true, ref: true, name: true, currency: true, balance: true, bookWorthMain: true },
  });
  const done = new Set(
    (await tx.journalEntry.findMany({ where: { sourceType: "BOOK_WORTH" }, select: { sourceId: true } })).map((e) => e.sourceId),
  );
  const now = new Date();
  const out: SettledWorth[] = [];

  for (const a of accounts) {
    const row = { accountId: a.id, ref: a.ref, name: a.name, currency: a.currency, balance: a.balance };
    const perMain = await perMainRateOn(a.currency, now, tx);
    const worth = a.bookWorthMain ?? (a.balance.isZero() ? a.balance : worthInMain(a.balance, perMain));
    if (!worth) {
      out.push({ ...row, worth: null, journal: null, difference: null });
      continue;
    }
    if (!a.bookWorthMain) await tx.bankAccount.update({ where: { id: a.id }, data: { bookWorthMain: worth } });

    const [carried] = opts.journal
      ? await tx.$queryRawUnsafe<{ held: string; usd: string }[]>(
          `SELECT COALESCE(SUM(${HELD_SQL}), 0)::text AS "held", COALESCE(SUM(l."debitMain" - l."creditMain"), 0)::text AS "usd"
             FROM "JournalLine" l
             JOIN "JournalEntry" e ON e."id" = l."entryId"
             JOIN "LedgerAccount" la ON la."id" = l."accountId"
            WHERE e."status" = 'POSTED' AND la."systemKey" = $1`,
          `cash:${a.id}`,
        )
      : [];
    // A journal missing some of the money cannot say what it cost.
    const journal = carried && a.balance.equals(carried.held) ? new Prisma.Decimal(carried.usd) : null;
    const difference = journal && !done.has(a.id) ? worth.minus(journal) : null;
    if (difference && !difference.isZero()) {
      const side = (gain: boolean) => (gain ? { debitMain: difference.abs() } : { creditMain: difference.abs() });
      await postJournal(tx, {
        date: now,
        kind: "AUTO",
        sourceType: "BOOK_WORTH",
        sourceId: a.id,
        reason: `Book worth of ${a.name} set at the latest rate`,
        createdById: opts.userId ?? null,
        // Only the worth moves; not a dinar does.
        allowZeroAmount: true,
        lines: [
          {
            accountId: await cashAccountId(tx, a.id),
            ...side(difference.isPositive()),
            amount: "0",
            currency: a.currency,
            rate: perMain ?? "1",
            bankAccountId: a.id,
          },
          {
            accountId: await systemAccountId(tx, "realisedFx"),
            ...side(!difference.isPositive()),
            amount: difference.abs(),
            currency: MEASURE_CURRENCY,
            rate: "1",
          },
        ],
      });
    }
    out.push({ ...row, worth, journal, difference });
  }
  return out;
}
