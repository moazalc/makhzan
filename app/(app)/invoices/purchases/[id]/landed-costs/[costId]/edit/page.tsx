import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getLandedCostById,
  getCostCategories,
} from "@/modules/invoices/queries";
import { LandedCostBuilder } from "@/modules/invoices/components/landed-cost-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";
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
  // The invoiceId check keeps a document from being edited through some other
  // invoice's URL. Editable after receipt too (books 3d).
  if (!invoice || !doc || doc.invoiceId !== id) notFound();

  const categories = await getCostCategories();
  const canCreateCategory = can(await getCurrentUser(), "expenses:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.landedCosts;

  return (
    <Page width="full">
      <LandedCostBuilder
        heading={{
          title: (
            <>
              {t.editTitle} · {doc.ref}
            </>
          ),
          subtitle: t.subtitle,
        }}
        invoiceId={id}
        invoiceRef={invoice.vendorRef ?? invoice.ref}
        mainCurrency={await getMainCurrency()}
        invoiceNet={invoice.subtotalMain?.toString() ?? ""}
        perMain={await perMainRates()}
        categories={categories}
        canCreateCategory={canCreateCategory}
        backHref={`/invoices/purchases/${id}`}
        received={doc.received}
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
            perMain: l.perMain,
          })),
        }}
      />
    </Page>
  );
}
