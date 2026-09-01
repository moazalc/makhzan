import "server-only";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { formatDate, formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { listAttachmentsFor } from "@/modules/attachments/rollup";
import type { RollupGroup } from "@/modules/attachments/components/attachment-rollup";

// ---------------------------------------------------------------------------
// "Show me all the paper behind this account / this party."
//
// The rollup's SHAPE is generic (modules/attachments/rollup.ts). What each
// group is CALLED is not: a voucher number, a value date and a signed amount
// are banking's facts, so the naming lives here, next to the ledger that owns
// them.
//
// ## Why the query runs attachments-first
//
// `Attachment.entityId` is not a foreign key, so no join reaches from a bank
// account to the files on its transactions in one statement. Of the two ways
// round it, this file takes the one that scales with the number of FILES rather
// than the number of transactions:
//
//   • transactions-first — every id on the account, then count files for them —
//     puts a five-figure `IN (…)` list in the query for an account that has
//     been running for two years, to find the dozen rows that have a document.
//
//   • attachments-first — the distinct entity ids that HAVE files, narrowed to
//     this account — is bounded by how much paper anyone has actually uploaded,
//     which is a human quantity. It is also the number the page is about.
//
// The `MAX_GROUPS` cap below is on the SECOND step, so the list is the newest
// documented movements rather than an arbitrary slice.
// ---------------------------------------------------------------------------

/**
 * The most documented movements one page will show. A detail tab is a place to
 * find a recent slip, not an archive to page through — the export on the ledger
 * tab is the tool for a whole year. Kept low enough that the group list never
 * becomes the reason a page is slow.
 */
const MAX_GROUPS = 50;

/** Distinct ids of `entityType` records that carry at least one file. */
async function attachedIds(entityType: "AccountTransaction" | "CreditEntry") {
  const rows = await prisma.attachment.groupBy({
    by: ["entityId"],
    where: { entityType },
    // Uses the (entityType, entityId, createdAt) index the table already
    // carries for its only other read.
  });
  return rows.map((row) => row.entityId);
}

function dateLabel(date: Date, locale: Locale, calendar: Calendar) {
  return formatDate(date, { locale, calendar });
}

/**
 * Every file filed against one bank account's transactions, newest movement
 * first.
 *
 * Gated on `banking:read`, which is also what `listAttachmentsFor` enforces for
 * the files themselves — the account page already holds it, so this is belt and
 * braces rather than the only check.
 */
export async function getAccountDocuments(
  accountId: string,
  locale: Locale,
  calendar: Calendar,
): Promise<RollupGroup[]> {
  await enforce("banking:read");

  const candidates = await attachedIds("AccountTransaction");
  if (candidates.length === 0) return [];

  const txns = await prisma.accountTransaction.findMany({
    where: { id: { in: candidates }, accountId },
    orderBy: [{ valueDate: "desc" }, { createdAt: "desc" }],
    take: MAX_GROUPS,
    select: {
      id: true,
      ref: true,
      valueDate: true,
      amountDelta: true,
      description: true,
      account: { select: { currency: true } },
    },
  });
  if (txns.length === 0) return [];

  const files = await listAttachmentsFor(
    "AccountTransaction",
    txns.map((txn) => txn.id),
  );

  return txns.map((txn) => ({
    anchorId: `txn-${txn.id}`,
    // The voucher number is the handle that ties this to the printed slip. Rows
    // written before vouchers were numbered fall back to their date, which is
    // the only other thing anyone could recognise them by.
    title: txn.ref ?? dateLabel(txn.valueDate, locale, calendar),
    subtitle: [
      dateLabel(txn.valueDate, locale, calendar),
      formatMoney(txn.amountDelta, txn.account.currency, locale),
      txn.description,
    ]
      .filter(Boolean)
      .join(" · "),
    // A transaction has no page of its own, so the link is the ledger tab
    // SEARCHED for this voucher — `listTransactions` matches `q` against `ref`,
    // which lands the reader on the one row. Null when the row predates
    // numbered vouchers: a search for nothing returns the whole ledger, and a
    // link that does that is worse than no link.
    href: txn.ref
      ? `/banking/${accountId}?tab=transactions&q=${encodeURIComponent(txn.ref)}`
      : null,
    files: files.get(txn.id) ?? [],
  }));
}

/**
 * Every file behind one party's آجل ledger, grouped by CREDIT ENTRY.
 *
 * Grouping by the entry rather than by the file's own record is what makes this
 * agree with the statement: a receipt's deposit slip is filed against the cash
 * leg while an opening balance's reconciliation is filed against the entry, and
 * a reader looking at the line "payment received 3,000" wants both under that
 * line — not two groups, one of which names a voucher they have never seen.
 * It is the same merge `StatementLine.documentCount` counts, so the paperclip
 * and this list can never disagree about how many files a line has.
 *
 * The anchor ids match the paperclip's deep link (`#entry-<id>`).
 */
export async function getPartyLedgerDocuments(
  partyId: string,
  locale: Locale,
  calendar: Calendar,
): Promise<RollupGroup[]> {
  await enforce("banking:read");

  const [attachedEntries, attachedTxns] = await Promise.all([
    attachedIds("CreditEntry"),
    attachedIds("AccountTransaction"),
  ]);
  if (attachedEntries.length === 0 && attachedTxns.length === 0) return [];

  // One query for both halves: an entry qualifies if IT carries files, or if the
  // cash transaction that settled it does.
  const entries = await prisma.creditEntry.findMany({
    where: {
      counterpartyId: partyId,
      OR: [{ id: { in: attachedEntries } }, { cashTxnId: { in: attachedTxns } }],
    },
    orderBy: [{ valueDate: "desc" }, { createdAt: "desc" }],
    take: MAX_GROUPS,
    select: {
      id: true,
      cashTxnId: true,
      type: true,
      currency: true,
      valueDate: true,
      amountDelta: true,
      description: true,
      cashTxn: { select: { ref: true } },
    },
  });
  if (entries.length === 0) return [];

  const [entryFiles, txnFiles] = await Promise.all([
    listAttachmentsFor(
      "CreditEntry",
      entries.map((entry) => entry.id),
    ),
    listAttachmentsFor(
      "AccountTransaction",
      entries.map((entry) => entry.cashTxnId).filter((id) => id !== null),
    ),
  ]);

  const dict = await getDictionary(locale);
  const typeLabel = dict.thirdParties.statement.entryType;

  return entries.map((entry) => ({
    anchorId: `entry-${entry.id}`,
    // The settling voucher when there is one, since that is the number on the
    // paper; the entry's own type when there is not, because an opening balance
    // has no reference and calling it by its date alone says too little.
    title: entry.cashTxn?.ref ?? typeLabel[entry.type],
    subtitle: [
      dateLabel(entry.valueDate, locale, calendar),
      formatMoney(entry.amountDelta.abs(), entry.currency, locale),
      entry.description,
    ]
      .filter(Boolean)
      .join(" · "),
    // The statement is where this row is read, with the internal columns on so
    // the reader lands looking at the same view the paperclip came from.
    href: `/third-parties/${partyId}?tab=statement&links=1`,
    files: [...(entryFiles.get(entry.id) ?? []), ...(entry.cashTxnId ? (txnFiles.get(entry.cashTxnId) ?? []) : [])],
  }));
}
