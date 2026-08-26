// Where an invoice lives. Sales and purchases are the same table but two
// routes, so every link to a document has to branch on direction — a branch
// currently hand-written at half a dozen call sites in actions.ts. New code
// goes through here; the existing sites can adopt it when they are next
// touched.
//
// No "server-only": columns are rendered by Server Components but the module
// must stay importable from anywhere.

export type InvoiceDirectionLike = "SALE" | "PURCHASE";

export function invoiceHref(direction: InvoiceDirectionLike, id: string): string {
  return direction === "PURCHASE" ? `/invoices/purchases/${id}` : `/invoices/${id}`;
}
