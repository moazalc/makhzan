import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getLandedCostById,
  getCostCategories,
} from "@/modules/invoices/queries";
import { LandedCostBuilder } from "@/modules/invoices/components/landed-cost-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";

export default async function EditLandedCostPage({
  params,
}: {
  params: Promise<{ id: string; costId: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id, costId } = await params;
  const [invoice, doc] = await Promise.all([getInvoiceById(id), getLandedCostById(costId)]);
  // `locked` is the real guard — once the goods are received the multiplier is
  // inside Product.costPrice and every movement it wrote, so there is nothing
  // this screen could honestly change. The invoiceId check keeps a document from
  // being edited through some other invoice's URL.
  if (!invoice || !doc || doc.invoiceId !== id || doc.locked) notFound();

  const categories = await getCostCategories();
  const canCreateCategory = can(await getCurrentUser(), "expenses:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.landedCosts;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t.editTitle} · {doc.ref}
        </h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <LandedCostBuilder
        invoiceId={id}
        invoiceRef={invoice.vendorRef ?? invoice.ref}
        baseCurrency={await getBaseCurrency()}
        invoiceNetBase={invoice.subtotalBase.toString()}
        categories={categories}
        canCreateCategory={canCreateCategory}
        backHref={`/invoices/purchases/${id}`}
        edit={{
          id: doc.id,
          containerNo: doc.containerNo ?? "",
          note: doc.note ?? "",
          date: doc.date.toISOString().slice(0, 10),
          lines: doc.lines.map((l) => ({
            label: l.label,
            categoryId: l.categoryId,
            amount: l.amount,
            currency: l.currency,
            exchangeRate: l.exchangeRate,
          })),
        }}
      />
    </div>
  );
}
