import "server-only";
import { prisma } from "@/lib/prisma";
import { invoiceHref } from "@/modules/invoices/href";
import type { AttachableType } from "@/lib/attachments/entities";

// ---------------------------------------------------------------------------
// "What is this file attached to?" — for a page of documents at a time.
//
// `Attachment.entityId` is not a foreign key (see the schema header: no Prisma
// relation can point at sixteen models at once), so a document row carries the
// id of an expense and nothing that says which expense. The Documents list is
// unusable without that, and there is no join that produces it.
//
// ## Why it is batched by TYPE
//
// Resolving each row on its own is one query per row across sixteen tables —
// fifty round trips for a twenty-row page, and the count grows with the page
// size. Instead the page's rows are grouped by `entityType` first, and each
// group is answered by ONE `findMany`. A page of twenty documents realistically
// touches three or four types, and can never touch more than sixteen, so the
// query count is small and — unlike the per-row version — bounded by the number
// of KINDS of record rather than the number of rows.
//
// This is the mirror image of modules/banking/document-rollup.ts, which asks
// "the files behind these movements". Same table, opposite direction.
//
// ## Why there is no permission check in this file
//
// There is nothing here to permit. Every caller passes rows that came out of a
// query already narrowed to `visibleAttachableTypes(...)`, so a type the viewer
// may not read has no row to resolve — the check happened before the list
// existed, which is the only place it can be made once for a whole page (see
// the note on that function). Adding an `enforce()` here would re-ask a
// question already answered and would not make a wrong caller safe; keeping
// this file to "turn ids into labels" is what makes that obvious.
// ---------------------------------------------------------------------------

/** A record identified for display: what to call it, and where it lives. */
export type EntityRef = {
  label: string;
  /**
   * Null when the record has no page of its own — a stock transfer, today.
   * Rendered as plain text rather than as a link to a 404, the same treatment
   * the audit trail gives an entity type it does not know.
   */
  href: string | null;
};

type Resolver = (ids: string[]) => Promise<Map<string, EntityRef>>;

/** Collect a query's rows into the id → ref map every resolver returns. */
function collect<T extends { id: string }>(
  rows: T[],
  toRef: (row: T) => EntityRef,
): Map<string, EntityRef> {
  return new Map(rows.map((row) => [row.id, toRef(row)]));
}

// Some records are documented but have no page of their own. Rather than drop
// the column to "—" on those rows, the link points at the record's PARENT: the
// deposit slip's account, the credit entry's party, the stock movement's
// product. That is where a person clicking "attached to" is trying to get, and
// it is the page that lists the row itself.
const RESOLVERS: Record<AttachableType, Resolver> = {
  Product: async (ids) =>
    collect(
      await prisma.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, label: true },
      }),
      (row) => ({ label: row.label, href: `/products/${row.id}` }),
    ),

  ThirdParty: async (ids) =>
    collect(
      await prisma.thirdParty.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      (row) => ({ label: row.name, href: `/third-parties/${row.id}` }),
    ),

  // Sales and purchases are one table and two routes, so the link branches on
  // direction — `invoiceHref` owns that branch.
  Invoice: async (ids) =>
    collect(
      await prisma.invoice.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true, number: true, direction: true },
      }),
      (row) => ({
        // The permanent number once it has one, the internal draft handle until
        // then — the same identity the invoice shows on its own page.
        label: row.number ?? row.ref,
        href: invoiceHref(row.direction, row.id),
      }),
    ),

  Order: async (ids) =>
    collect(
      await prisma.order.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true, direction: true },
      }),
      (row) => ({
        label: row.ref,
        href:
          row.direction === "PURCHASE"
            ? `/invoices/purchases/orders/${row.id}`
            : `/invoices/orders/${row.id}`,
      }),
    ),

  // No page of its own — a delivery note is read on the invoice it belongs to.
  Delivery: async (ids) =>
    collect(
      await prisma.delivery.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true, invoiceId: true },
      }),
      (row) => ({ label: row.ref, href: `/invoices/${row.invoiceId}` }),
    ),

  Receipt: async (ids) =>
    collect(
      await prisma.receipt.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({
        label: row.ref,
        href: `/invoices/purchases/receipts/${row.id}`,
      }),
    ),

  LandedCost: async (ids) =>
    collect(
      await prisma.landedCost.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({
        label: row.ref,
        href: `/invoices/purchases/landed-costs/${row.id}`,
      }),
    ),

  BankAccount: async (ids) =>
    collect(
      await prisma.bankAccount.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      (row) => ({ label: row.name, href: `/banking/${row.id}` }),
    ),

  Expense: async (ids) =>
    collect(
      await prisma.expense.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({ label: row.ref, href: `/banking/expenses/${row.id}` }),
    ),

  // A ledger row, read on its account's page. `ref` is the voucher number and
  // is optional — a movement written as the side effect of an invoice payment
  // never gets one — so the description stands in, and the account's own name
  // stands in after that. Never blank: this column is the only thing on the row
  // that says what the file is about.
  AccountTransaction: async (ids) =>
    collect(
      await prisma.accountTransaction.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          ref: true,
          description: true,
          accountId: true,
          account: { select: { name: true } },
        },
      }),
      (row) => ({
        label: row.ref ?? row.description ?? row.account.name,
        href: `/banking/${row.accountId}`,
      }),
    ),

  // The آجل ledger has no per-row page; the party's own page is the ledger.
  CreditEntry: async (ids) =>
    collect(
      await prisma.creditEntry.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          description: true,
          counterpartyId: true,
          counterparty: { select: { name: true } },
        },
      }),
      (row) => ({
        label: row.description ?? row.counterparty.name,
        href: `/third-parties/${row.counterpartyId}`,
      }),
    ),

  PartySettlement: async (ids) =>
    collect(
      await prisma.partySettlement.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({ label: row.ref, href: `/banking/settlements/${row.id}` }),
    ),

  Loan: async (ids) =>
    collect(
      await prisma.loan.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({ label: row.ref, href: `/banking/loans/${row.id}` }),
    ),

  Employee: async (ids) =>
    collect(
      await prisma.employee.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      (row) => ({ label: row.name, href: `/banking/employees/${row.id}` }),
    ),

  // The photo of the damaged pallet. The movement is a row on the product's
  // stock history, so that is where the link goes.
  StockMovement: async (ids) =>
    collect(
      await prisma.stockMovement.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          productId: true,
          product: { select: { label: true } },
        },
      }),
      (row) => ({
        label: row.product.label,
        href: `/products/${row.productId}`,
      }),
    ),

  // The one attachable record with nowhere to link: transfers are created and
  // executed, and are read back through the movements they generated. Renders
  // as plain text until a transfer detail page exists.
  StockTransfer: async (ids) =>
    collect(
      await prisma.stockTransfer.findMany({
        where: { id: { in: ids } },
        select: { id: true, ref: true },
      }),
      (row) => ({ label: row.ref, href: null }),
    ),
};

/** The map key. Ids are unique per type, not across types. */
export function refKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

/**
 * Identify the parent record of every document on a page, in one query per
 * distinct entity type.
 *
 * A record that has since been DELETED simply has no entry — its attachment
 * rows outlive it, because the pair is not a foreign key and only the parent's
 * own delete command clears them (`deleteAttachmentsFor`). The caller renders
 * those as unattached rather than pretending, which is also what makes this
 * list the place an orphaned file becomes visible at all.
 */
export async function resolveEntityRefs(
  rows: readonly { entityType: AttachableType; entityId: string }[],
): Promise<Map<string, EntityRef>> {
  const byType = new Map<AttachableType, Set<string>>();
  for (const row of rows) {
    const bucket = byType.get(row.entityType) ?? new Set<string>();
    bucket.add(row.entityId);
    byType.set(row.entityType, bucket);
  }

  const resolved = new Map<string, EntityRef>();
  await Promise.all(
    [...byType].map(async ([type, ids]) => {
      const found = await RESOLVERS[type]([...ids]);
      for (const [id, ref] of found) resolved.set(refKey(type, id), ref);
    }),
  );
  return resolved;
}
