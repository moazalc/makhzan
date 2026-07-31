import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getInvoiceLandedCosts,
  getCostCategories,
} from "@/modules/invoices/queries";
import { LandedCostBuilder } from "@/modules/invoices/components/landed-cost-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function NewLandedCostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  // Landed costs belong to a real, agreed purchase whose goods haven't landed:
  // a draft has nothing agreed yet, a credit note buys nothing, and a received
  // shipment is already valued. The detail page only links here when all three
  // hold, so anything else arriving at this URL is no page at all.
  if (
    !invoice ||
    invoice.direction !== "PURCHASE" ||
    invoice.type !== "INVOICE" ||
    invoice.status === "DRAFT" ||
    invoice.status === "CANCELLED"
  )
    notFound();

  const [landed, categories] = await Promise.all([
    getInvoiceLandedCosts(id),
    getCostCategories(),
  ]);
  if (landed?.locked) notFound();

  // The in-place category shortcut is a banking write, so it's offered only to
  // someone who could have made the category over there anyway.
  const canCreateCategory = can(await getCurrentUser(), "expenses:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.landedCosts;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <LandedCostBuilder
        invoiceId={invoice.id}
        invoiceRef={invoice.vendorRef ?? invoice.ref}
        baseCurrency={await getBaseCurrency()}
        invoiceNetBase={invoice.subtotalBase.toString()}
        categories={categories}
        canCreateCategory={canCreateCategory}
        backHref={`/invoices/purchases/${invoice.id}`}
      />
    </div>
  );
}
