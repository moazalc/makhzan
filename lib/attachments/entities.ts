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

type Attachable = {
  read: PermissionKey;
  write: PermissionKey;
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
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
    mimes: ["application/pdf"],
  },

  // --- third parties ------------------------------------------------------
  // Commercial registration, tax card, ID copy, signed price agreement.
  ThirdParty: {
    read: "third-parties:read",
    write: "third-parties:update",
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
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The vendor's quotation or proforma a purchase order was raised from; the
  // customer's own PO on the sale side.
  Order: {
    read: "invoices:read",
    write: "invoices:update",
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The signed, stamped delivery note that came back from the customer — the
  // proof produced when they say the goods never arrived.
  Delivery: {
    read: "invoices:read",
    write: "invoices:update",
    label: { en: "Signed delivery note", ar: "إذن التسليم الموقع" },
    defaultKind: "DOCUMENT",
  },
  // Packing list, and photos of what actually turned up when it is short or
  // damaged.
  Receipt: {
    read: "invoices:read",
    write: "invoices:update",
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // Nearly made of paper: customs declaration (بيان جمركي), bill of lading,
  // freight invoice, the clearing agent's bill. Nowhere else in the app can
  // hold a shipment's document folder.
  LandedCost: {
    read: "invoices:read",
    write: "invoices:update",
    label: { en: "Shipping documents", ar: "مستندات الشحن" },
    defaultKind: "DOCUMENT",
  },

  // --- banking ------------------------------------------------------------
  // The receipt. A نثريات module without one is the hole every accountant
  // complains about.
  Expense: {
    read: "expenses:manage",
    write: "expenses:manage",
    label: { en: "Receipt", ar: "الإيصال" },
    defaultKind: "DOCUMENT",
  },
  // Deposit slip, transfer confirmation, cheque photo.
  AccountTransaction: {
    read: "banking:read",
    write: "banking:update",
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },
  // The signed حوالة / مقاصة between two parties.
  PartySettlement: {
    read: "banking:read",
    write: "banking:settle",
    label: { en: "Signed agreement", ar: "الاتفاق الموقع" },
    defaultKind: "DOCUMENT",
  },
  // The agreement or promissory note (سند لأمر / كمبيالة) — legally the most
  // important paper the system touches.
  Loan: {
    read: "loans:manage",
    write: "loans:manage",
    label: { en: "Agreement", ar: "العقد" },
    defaultKind: "DOCUMENT",
  },
  // ID or passport copy, employment contract, qualifications.
  Employee: {
    read: "salaries:manage",
    write: "salaries:manage",
    label: { en: "Documents", ar: "المستندات" },
    defaultKind: "DOCUMENT",
  },

  // --- warehouses ---------------------------------------------------------
  // The photo of the damaged pallet behind a write-off. An adjustment with no
  // evidence is how shrinkage gets buried, so this one is image-first.
  StockMovement: {
    read: "stock:read",
    write: "stock:adjust",
    label: { en: "Evidence", ar: "الإثبات" },
    defaultKind: "IMAGE",
  },
  // The signed transfer note when stock moves between branches.
  StockTransfer: {
    read: "stock:read",
    write: "stock:transfer",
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
