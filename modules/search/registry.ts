import "server-only";
import { prisma } from "@/lib/prisma";
import { contains, searchWhere } from "@/lib/search";
import type { Locale } from "@/lib/i18n/config";
import type { PermissionKey } from "@/lib/rbac/permissions";
import { matchPartiesByDigits } from "@/modules/third-parties/service";
import { matchInvoicesByDigits } from "@/modules/invoices/service";
import type { HitType, SearchHit } from "./types";

// ---------------------------------------------------------------------------
// What the command palette can find, and where each hit goes.
//
// One entry per record type. Each declares the permission that governs it and
// nothing else about access: the fan-out in ./service.ts skips an entry whose
// permission the viewer lacks, so a record the corresponding page would refuse
// to show can never appear here. Declaring the key beside the query — rather
// than re-deriving it — is what keeps this from becoming a second, divergent
// answer to "who may see what".
//
// The `contains` field lists mirror each module's own list view, deliberately:
// if a column is searchable in the list, searching it here should find the same
// row. Where a list has a rule that cannot be expressed as a `contains` (phone
// numbers, whose stored characters differ from the typed ones), the module's
// own helper is imported rather than reimplemented.
//
// COST. Every entry here is a query on every debounced keystroke. They are
// capped at five rows, they run only for entities the viewer may read, and one
// that throws degrades its own section instead of the whole palette — but this
// list is not free to grow, and on a 1 vCPU VPS it is the reason MIN_QUERY_LENGTH
// exists.
// ---------------------------------------------------------------------------

export type Entity = {
  type: HitType;
  permission: PermissionKey;
  search: (q: string, take: number, locale: Locale) => Promise<SearchHit[]>;
};

/**
 * The name to show for a record that carries a primary (Arabic) name and an
 * optional English one. Same rule as `orgName` in lib/org-name.ts: falling back
 * to the primary is correct, not a gap — a product entered once under one name
 * is that name in both scripts.
 */
function pick(locale: Locale, primary: string, english?: string | null): string {
  const en = locale === "en" ? english?.trim() : null;
  return en || primary;
}

/** Joins the non-empty parts of a subtitle with the separator used throughout. */
function line(...parts: (string | null | undefined)[]): string | null {
  const kept = parts.filter((p) => p && p.trim()) as string[];
  return kept.length ? kept.join(" · ") : null;
}

export const ENTITIES: Entity[] = [
  {
    type: "product",
    permission: "products:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { label: contains(t) },
        { labelEn: contains(t) },
        { ref: contains(t) },
        { oemNumber: contains(t) },
        { alternativeNumber: contains(t) },
        { barcode: contains(t) },
        { carName: contains(t) },
        { manufacturer: { name: contains(t) } },
        { manufacturer: { nameEn: contains(t) } },
      ]);
      const rows = await prisma.product.findMany({
        // ACTIVE only, like the list view's default: an archived product is
        // hidden from lists precisely so it stops being offered.
        where: { status: "ACTIVE", ...(where ?? {}) },
        take,
        orderBy: { label: "asc" },
        select: {
          id: true,
          ref: true,
          label: true,
          labelEn: true,
          oemNumber: true,
          manufacturer: { select: { name: true, nameEn: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.label, r.labelEn),
        subtitle: line(
          r.ref,
          r.manufacturer && pick(locale, r.manufacturer.name, r.manufacturer.nameEn),
          r.oemNumber,
        ),
        href: `/products/${r.id}`,
      }));
    },
  },

  {
    type: "thirdParty",
    permission: "third-parties:read",
    async search(q, take) {
      // The one rule a `contains` cannot express — see lib/search.ts.
      const digits = await matchPartiesByDigits(q);
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { displayName: contains(t) },
        { firstName: contains(t) },
        { lastName: contains(t) },
        { code: contains(t) },
        { email: contains(t) },
        { phone: contains(t) },
        { mobile: contains(t) },
        { city: contains(t) },
        ...(digits.get(t)?.length ? [{ id: { in: digits.get(t)! } }] : []),
      ]);
      const rows = await prisma.thirdParty.findMany({
        // isWalkIn excluded for the same reason the list excludes it: the
        // counter's customer is a bucket, not a party anyone means to open.
        where: { status: "ACTIVE", isWalkIn: false, ...(where ?? {}) },
        take,
        orderBy: { name: "asc" },
        select: {
          id: true,
          code: true,
          name: true,
          displayName: true,
          mobile: true,
          phone: true,
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.displayName?.trim() || r.name,
        subtitle: line(r.code, r.mobile || r.phone),
        href: `/third-parties/${r.id}`,
      }));
    },
  },

  {
    type: "invoice",
    permission: "invoices:read",
    async search(q, take) {
      const digits = await matchInvoicesByDigits(q);
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { number: contains(t) },
        { vendorRef: contains(t) },
        { customer: { name: contains(t) } },
        { walkInName: contains(t) },
        { walkInPhone: contains(t) },
        ...(digits.get(t)?.length ? [{ id: { in: digits.get(t)! } }] : []),
      ]);
      const rows = await prisma.invoice.findMany({
        // Both directions and both types in one section: someone hunting a
        // document number does not first decide whether it was a sale.
        where: where ?? {},
        take,
        orderBy: { date: "desc" },
        select: {
          id: true,
          ref: true,
          number: true,
          direction: true,
          walkInName: true,
          customer: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.number || r.ref,
        subtitle: line(r.walkInName || r.customer?.name),
        href:
          r.direction === "PURCHASE"
            ? `/invoices/purchases/${r.id}`
            : `/invoices/${r.id}`,
      }));
    },
  },

  {
    type: "order",
    permission: "invoices:read",
    async search(q, take) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { customer: { name: contains(t) } },
      ]);
      const rows = await prisma.order.findMany({
        where: where ?? {},
        take,
        orderBy: { date: "desc" },
        select: {
          id: true,
          ref: true,
          direction: true,
          customer: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: line(r.customer?.name),
        href:
          r.direction === "PURCHASE"
            ? `/invoices/purchases/orders/${r.id}`
            : `/invoices/orders/${r.id}`,
      }));
    },
  },

  {
    type: "account",
    permission: "banking:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { nameEn: contains(t) },
        { ref: contains(t) },
        { bankName: contains(t) },
        { accountNumber: contains(t) },
        { iban: contains(t) },
      ]);
      const rows = await prisma.bankAccount.findMany({
        where: { status: "ACTIVE", ...(where ?? {}) },
        take,
        orderBy: { name: "asc" },
        select: {
          id: true,
          ref: true,
          name: true,
          nameEn: true,
          bankName: true,
          currency: true,
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.name, r.nameEn),
        subtitle: line(r.ref, r.bankName, r.currency),
        href: `/banking/${r.id}`,
      }));
    },
  },

  {
    type: "warehouse",
    permission: "warehouses:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { nameEn: contains(t) },
        { ref: contains(t) },
        { city: contains(t) },
      ]);
      const rows = await prisma.warehouse.findMany({
        where: { status: "ACTIVE", ...(where ?? {}) },
        take,
        orderBy: { name: "asc" },
        select: { id: true, ref: true, name: true, nameEn: true, city: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.name, r.nameEn),
        subtitle: line(r.ref, r.city),
        href: `/products/warehouses/${r.id}`,
      }));
    },
  },

  {
    type: "employee",
    permission: "banking:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { nameEn: contains(t) },
        { ref: contains(t) },
      ]);
      const rows = await prisma.employee.findMany({
        where: { status: "ACTIVE", ...(where ?? {}) },
        take,
        orderBy: { name: "asc" },
        select: { id: true, ref: true, name: true, nameEn: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.name, r.nameEn),
        subtitle: r.ref,
        href: `/banking/employees/${r.id}`,
      }));
    },
  },

  {
    type: "expense",
    permission: "banking:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { note: contains(t) },
        { category: { name: contains(t) } },
        { category: { nameEn: contains(t) } },
      ]);
      const rows = await prisma.expense.findMany({
        where: where ?? {},
        take,
        orderBy: { date: "desc" },
        select: {
          id: true,
          ref: true,
          note: true,
          category: { select: { name: true, nameEn: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: line(
          r.category && pick(locale, r.category.name, r.category.nameEn),
          r.note,
        ),
        href: `/banking/expenses/${r.id}`,
      }));
    },
  },

  {
    type: "loan",
    permission: "banking:read",
    async search(q, take) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { note: contains(t) },
        { counterparty: { name: contains(t) } },
      ]);
      const rows = await prisma.loan.findMany({
        where: where ?? {},
        take,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          ref: true,
          note: true,
          counterparty: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: line(r.counterparty?.name, r.note),
        href: `/banking/loans/${r.id}`,
      }));
    },
  },

  {
    type: "payslip",
    permission: "banking:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { employee: { name: contains(t) } },
        { employee: { nameEn: contains(t) } },
      ]);
      const rows = await prisma.payslip.findMany({
        where: where ?? {},
        take,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          ref: true,
          employee: { select: { name: true, nameEn: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: r.employee
          ? pick(locale, r.employee.name, r.employee.nameEn)
          : null,
        href: `/banking/payslips/${r.id}`,
      }));
    },
  },

  {
    type: "transfer",
    permission: "banking:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { note: contains(t) },
        { fromAccount: { name: contains(t) } },
        { toAccount: { name: contains(t) } },
      ]);
      const rows = await prisma.accountTransfer.findMany({
        where: where ?? {},
        take,
        orderBy: { valueDate: "desc" },
        select: {
          id: true,
          ref: true,
          fromAccount: { select: { name: true, nameEn: true } },
          toAccount: { select: { name: true, nameEn: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: line(
          pick(locale, r.fromAccount.name, r.fromAccount.nameEn),
          pick(locale, r.toAccount.name, r.toAccount.nameEn),
        ),
        href: `/banking/transfers/${r.id}`,
      }));
    },
  },

  // A cash movement has no page of its own, so the hit lands on its ACCOUNT's
  // ledger pre-filtered to the row — `?q=` is the same parameter the table's own
  // search box writes, and `listTransactions` matches both refs. That keeps the
  // user in the app shell with the running balance, the voucher link and the
  // reverse button around the row, rather than dropping them into the (print)
  // voucher layout with no way back.
  {
    type: "transaction",
    permission: "banking:read",
    async search(q, take, locale) {
      // Only the two REFERENCE columns, not description or counterparty: the
      // ledger is the largest table in the database and the party/expense/
      // invoice entries already answer a search by name. Someone typing here is
      // holding a number.
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { externalRef: contains(t) },
      ]);
      const rows = await prisma.accountTransaction.findMany({
        where: where ?? {},
        take,
        orderBy: { valueDate: "desc" },
        select: {
          id: true,
          ref: true,
          externalRef: true,
          accountId: true,
          account: { select: { name: true, nameEn: true } },
          counterparty: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        // The voucher number is the identity; the transcribed reference stands
        // in only for the rows written before vouchers were numbered.
        title: r.ref ?? r.externalRef ?? "—",
        subtitle: line(
          // Shown whenever it is not already the title, because it is very often
          // the thing that was typed to find this row.
          r.ref ? r.externalRef : null,
          pick(locale, r.account.name, r.account.nameEn),
          r.counterparty?.name,
        ),
        href: `/banking/${r.accountId}?q=${encodeURIComponent(r.ref ?? r.externalRef ?? "")}`,
      }));
    },
  },

  {
    type: "settlement",
    permission: "banking:read",
    async search(q, take) {
      const where = searchWhere(q, (t) => [
        { ref: contains(t) },
        { note: contains(t) },
        { fromParty: { name: contains(t) } },
        { toParty: { name: contains(t) } },
      ]);
      const rows = await prisma.partySettlement.findMany({
        where: where ?? {},
        take,
        orderBy: { valueDate: "desc" },
        select: {
          id: true,
          ref: true,
          fromParty: { select: { name: true } },
          toParty: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.ref,
        subtitle: line(r.fromParty?.name, r.toParty?.name),
        href: `/banking/settlements/${r.id}`,
      }));
    },
  },

  {
    type: "user",
    permission: "users:read",
    async search(q, take) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { email: contains(t) },
      ]);
      const rows = await prisma.user.findMany({
        where: where ?? {},
        take,
        orderBy: { name: "asc" },
        select: { id: true, name: true, email: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.name,
        subtitle: r.email,
        href: `/settings/users/${r.id}`,
      }));
    },
  },

  {
    type: "role",
    permission: "roles:read",
    async search(q, take) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { description: contains(t) },
      ]);
      const rows = await prisma.role.findMany({
        where: where ?? {},
        take,
        orderBy: { name: "asc" },
        select: { id: true, name: true, description: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: r.name,
        subtitle: r.description,
        href: `/settings/roles/${r.id}`,
      }));
    },
  },

  // Categories and manufacturers have no detail page of their own — both are
  // managed in a table on their list page. The hit therefore lands on that
  // list rather than on the record, which is still the fastest way to reach it.
  {
    type: "category",
    permission: "products:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { nameEn: contains(t) },
      ]);
      const rows = await prisma.productCategory.findMany({
        where: where ?? {},
        take,
        orderBy: { name: "asc" },
        select: { id: true, name: true, nameEn: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.name, r.nameEn),
        subtitle: null,
        href: "/products/categories",
      }));
    },
  },

  {
    type: "manufacturer",
    permission: "products:read",
    async search(q, take, locale) {
      const where = searchWhere(q, (t) => [
        { name: contains(t) },
        { nameEn: contains(t) },
      ]);
      const rows = await prisma.manufacturer.findMany({
        where: where ?? {},
        take,
        orderBy: { name: "asc" },
        select: { id: true, name: true, nameEn: true, country: true },
      });
      return rows.map((r) => ({
        id: r.id,
        title: pick(locale, r.name, r.nameEn),
        subtitle: r.country,
        href: "/products/manufacturers",
      }));
    },
  },
];
