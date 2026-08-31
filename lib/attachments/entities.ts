// ---------------------------------------------------------------------------
// The attachable-entity catalog — the SINGLE SOURCE OF TRUTH for what can carry
// attachments and who may see them, in the same spirit as lib/rbac/permissions.ts
// and lib/audit-actions.ts.
//
// THE POINT OF THIS FILE: an attachment has no permission of its own. There is
// no `attachments:read` key, deliberately. A file inherits the permission of the
// record it hangs off, resolved here — so a warehouse clerk who cannot open
// /banking/expenses cannot open the receipt stapled to one either, and that
// stays true for every entity added later without anyone remembering to think
// about it. Inventing a separate key would have made "can see attachments" a
// grant that quietly crosses every module boundary in the app.
//
// `read`  gates listing an entity's files and downloading one.
// `write` gates uploading, captioning and deleting.
//
// Client-safe: no server-only imports. The upload component reads the labels
// and the default kind from here.
// ---------------------------------------------------------------------------

import type { Locale } from "@/lib/i18n/config";
import type { PermissionKey } from "@/lib/rbac/permissions";

type Label = Record<Locale, string>;

/** Mirrors the Prisma `AttachmentKind` enum; declared locally to stay client-safe. */
export type AttachmentKindKey = "IMAGE" | "DOCUMENT";

/**
 * Which module a record type belongs to — the axis /documents filters on.
 *
 * The values are `ModuleNav.id`s from lib/navigation.ts, deliberately: the
 * Documents filter builds its options by looking those ids up in the nav
 * registry, so the module names in the filter are the module names in the
 * topbar, in both languages, without a second set of translations to keep in
 * step. A module id that stops existing is a compile error at the lookup.
 *
 * Stock lives under `products` because that is where its routes are today
 * (/products/warehouses/*). If warehouses is ever promoted to a module of its
 * own, the two `module:` words on StockMovement and StockTransfer are the whole
 * change on this side.
 */
export const ATTACHMENT_MODULES = [
  "third-parties",
  "products",
  "banking",
  "invoices",
] as const;

export type AttachmentModule = (typeof ATTACHMENT_MODULES)[number];

type Attachable = {
  read: PermissionKey;
  write: PermissionKey;
  /** Which module's records these are — see `ATTACHMENT_MODULES`. */
  module: AttachmentModule;
  /**
   * What this KIND OF RECORD is called, for the Documents list's type filter
   * and its "attached to" column — "Purchase invoice", "Goods receipt".
   *
   * Distinct from `label` below, which names the CARD on a record's own page
   * and is written from that page's point of view: LandedCost's card says
   * "Shipping documents" and Loan's says "Agreement", neither of which is a
   * usable answer to "what type of record is this file attached to?".
   */
  typeLabel: Label;
  /** What the card is called on the entity's page. */
  label: Label;
  /** What the picker offers first. IMAGE renders a gallery, DOCUMENT a list. */
  defaultKind: AttachmentKindKey;
  /**
   * NARROWS what this entity's Attachments card accepts, below the namespace's
   * own list. Absent means the namespace rule stands (images and PDFs).
   *
   * Products are the only user today: their photos are a field on the product
   * form, so the card beside it takes PDFs only and there is no second place a
   * photo could end up. Narrowing here is a courtesy that shapes the file
   * picker — lib/storage re-checks the real bytes against the NAMESPACE rule,
   * so this list can never widen what the server will store.
   */
  mimes?: readonly string[];
};

export const ATTACHABLE = {
  // --- products -----------------------------------------------------------
  // Products carry BOTH kinds, and they are kept apart on purpose.
  //
  // The photos — the part, the box, the label — are the identifying data for a
  // parts catalog, so they are edited as a FIELD of the product form
  // (modules/products/components/product-photos-field.tsx) and shown in the
  // list and on the Identification panel. This registry entry is what the
  // DOCUMENTS card beside them uses: a datasheet, a supplier's catalogue page.
  //
  // PDF-only, which is the whole separation. The one genuinely ambiguous file —
  // a photograph OF a paper document — cannot be filed under Documents here, so
  // "is this a photo or a document?" is never a judgement call a user has to
  // make. Both still live in one Attachment table under entityType "Product",
  // told apart by `kind`, so uploads keep landing in the product's own Activity
  // card the way every other module's do.
  Product: {
    read: "products:read",
    write: "products:update",
    module: "products",
    typeLabel: { en: "Product", ar: "منتج" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
    mimes: ["application/pdf"],
  },

  // --- third parties ------------------------------------------------------
  // Commercial registration, tax card, ID copy, signed price agreement.
  ThirdParty: {
    read: "third-parties:read",
    write: "third-parties:update",
    module: "third-parties",
    typeLabel: { en: "Third party", ar: "جهة تعامل" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },

  // --- invoices module ----------------------------------------------------
  // On a PURCHASE invoice this is the vendor's own invoice, the scan that sits
  // beside the `vendorRef` we transcribed off it. On a SALE invoice it is the
  // stamped copy that came back.
  Invoice: {
    read: "invoices:read",
    write: "invoices:update",
    module: "invoices",
    typeLabel: { en: "Invoice", ar: "فاتورة" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The vendor's quotation or proforma a purchase order was raised from; the
  // customer's own PO on the sale side.
  Order: {
    read: "invoices:read",
    write: "invoices:update",
    module: "invoices",
    typeLabel: { en: "Order", ar: "طلب" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The signed, stamped delivery note that came back from the customer — the
  // proof produced when they say the goods never arrived.
  Delivery: {
    read: "invoices:read",
    write: "invoices:update",
    module: "invoices",
    typeLabel: { en: "Delivery note", ar: "إذن تسليم" },
    label: { en: "Signed delivery note", ar: "إذن التسليم الموقع" },
    defaultKind: "DOCUMENT",
  },
  // Packing list, and photos of what actually turned up when it is short or
  // damaged.
  Receipt: {
    read: "invoices:read",
    write: "invoices:update",
    module: "invoices",
    typeLabel: { en: "Goods receipt", ar: "إذن استلام" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // Nearly made of paper: customs declaration (بيان جمركي), bill of lading,
  // freight invoice, the clearing agent's bill. Nowhere else in the app can
  // hold a shipment's document folder.
  LandedCost: {
    read: "invoices:read",
    write: "invoices:update",
    module: "invoices",
    typeLabel: { en: "Landed cost", ar: "تكلفة استيراد" },
    label: { en: "Shipping documents", ar: "مستندات الشحن" },
    defaultKind: "DOCUMENT",
  },

  // --- banking ------------------------------------------------------------
  // The account's own paperwork, as opposed to any one movement's: the bank's
  // account-opening form, a signed mandate, the monthly PDF statement the bank
  // sends. Distinct from `AccountTransaction` below, and deliberately so — a
  // bank statement covering March is not a document about any single deposit,
  // and filing it against one would bury it.
  BankAccount: {
    read: "banking:read",
    write: "banking:update",
    module: "banking",
    typeLabel: { en: "Account", ar: "حساب" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The receipt. A نثريات module without one is the hole every accountant
  // complains about.
  Expense: {
    read: "expenses:manage",
    write: "expenses:manage",
    module: "banking",
    typeLabel: { en: "Expense", ar: "مصروف" },
    label: { en: "Receipt", ar: "الإيصال" },
    defaultKind: "DOCUMENT",
  },
  // Deposit slip, transfer confirmation, cheque photo.
  AccountTransaction: {
    read: "banking:read",
    write: "banking:update",
    module: "banking",
    typeLabel: { en: "Account movement", ar: "حركة حساب" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // A row on the آجل ledger that never touched cash — a party's opening
  // balance carried in from before go-live, or a تسوية asserting what somebody
  // owes. These are the two entries in the whole system with NO document behind
  // them by construction, which is exactly why they need somewhere to keep one:
  // the signed reconciliation the opening figure was agreed from, the note the
  // adjustment was authorised by. Same argument `StockMovement` carries below.
  //
  // Entries that DO have a cash leg (a receipt, an invoice payment) keep their
  // paper on that leg's `AccountTransaction` instead — the deposit slip is a
  // fact about the money, not about the obligation it cleared. Both sources are
  // merged by `modules/attachments/rollup.ts` wherever a ledger is listed.
  //
  // Written under `banking:manual-entry` — the key for putting a hand-written
  // row on the ledger at all. A تسوية additionally needs `banking:adjust` to
  // post, but the seats that hold it hold manual-entry too; gating the FILE on
  // the stricter of the two would mean an adjustment nobody could evidence.
  CreditEntry: {
    read: "banking:read",
    write: "banking:manual-entry",
    module: "banking",
    typeLabel: { en: "Credit entry", ar: "قيد آجل" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The signed حوالة / مقاصة between two parties.
  PartySettlement: {
    read: "banking:read",
    write: "banking:settle",
    module: "banking",
    typeLabel: { en: "Party settlement", ar: "تسوية بين طرفين" },
    label: { en: "Signed agreement", ar: "الاتفاق الموقع" },
    defaultKind: "DOCUMENT",
  },
  // The agreement or promissory note (سند لأمر / كمبيالة) — legally the most
  // important paper the system touches.
  Loan: {
    read: "loans:manage",
    write: "loans:manage",
    module: "banking",
    typeLabel: { en: "Loan", ar: "قرض" },
    label: { en: "Agreement", ar: "العقد" },
    defaultKind: "DOCUMENT",
  },
  // ID or passport copy, employment contract, qualifications.
  Employee: {
    read: "salaries:manage",
    write: "salaries:manage",
    module: "banking",
    typeLabel: { en: "Employee", ar: "موظف" },
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },

  // --- warehouses ---------------------------------------------------------
  // The photo of the damaged pallet behind a write-off. An adjustment with no
  // evidence is how shrinkage gets buried, so this one is image-first.
  StockMovement: {
    read: "stock:read",
    write: "stock:adjust",
    module: "products",
    typeLabel: { en: "Stock movement", ar: "حركة مخزون" },
    label: { en: "Evidence", ar: "الإثبات" },
    defaultKind: "IMAGE",
  },
  // The signed transfer note when stock moves between branches.
  StockTransfer: {
    read: "stock:read",
    write: "stock:transfer",
    module: "products",
    typeLabel: { en: "Stock transfer", ar: "تحويل مخزون" },
    label: { en: "Signed transfer note", ar: "إذن النقل الموقع" },
    defaultKind: "DOCUMENT",
  },
} as const satisfies Record<string, Attachable>;

export type AttachableType = keyof typeof ATTACHABLE;

export const ATTACHABLE_TYPES = Object.keys(ATTACHABLE) as AttachableType[];

/**
 * Narrow an untrusted string to a declared entity type. Every service entry
 * point runs its `entityType` through this before it reaches Prisma: the column
 * is not a foreign key, so this function is the only thing standing between it
 * and arbitrary caller-supplied values.
 */
export function isAttachable(value: string): value is AttachableType {
  return Object.hasOwn(ATTACHABLE, value);
}

export function attachableOf(type: AttachableType): Attachable {
  return ATTACHABLE[type];
}

/** The record types belonging to one module — the Documents module filter. */
export function typesInModule(module: AttachmentModule): AttachableType[] {
  return ATTACHABLE_TYPES.filter((type) => ATTACHABLE[type].module === module);
}

/**
 * The record types a viewer may see files of, given their own permissions.
 *
 * This is what lets /documents exist WITHOUT a `documents:read` key. The header
 * of this file explains why there is no such key: a file borrows the permission
 * of the record it hangs off, and a grant that spanned every module would undo
 * that in one checkbox. A cross-module LIST has the same problem in a sharper
 * form — it is one query over sixteen entity types at once.
 *
 * The answer is to narrow the query to the types the reader is already allowed
 * to read, and then let the reader see everything the narrowed query returns.
 * That is sound for exactly the reason modules/attachments/rollup.ts documents:
 * every row of one `entityType` shares one permission, so a per-TYPE check is a
 * per-ROW check. Expense receipts are not hidden rows in someone's table, they
 * are simply not in the `where` — no 403, no partial page, and nothing to leak
 * through a total or a filter count.
 *
 * An empty result means an empty table, which is the same worst case the
 * settings hub already accepts: a page that shows nothing, never a denial.
 *
 * Takes a predicate rather than a user so it stays client-safe and testable —
 * pass `(key) => can(user, key)` on the server.
 */
export function visibleAttachableTypes(
  can: (key: PermissionKey) => boolean,
): AttachableType[] {
  return ATTACHABLE_TYPES.filter((type) => can(ATTACHABLE[type].read));
}
