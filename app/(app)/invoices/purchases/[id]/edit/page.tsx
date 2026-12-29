import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getVendorOptions,
  getInvoiceById,
  getProductsByIds,
  getPurchasableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { DocumentBuilder } from "@/modules/invoices/components/document-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";
import { editTargetOf } from "@/modules/invoices/edit-target";

export default async function EditVendorInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (
    !invoice ||
    invoice.status !== "DRAFT" ||
    invoice.direction !== "PURCHASE" ||
    invoice.type !== "INVOICE"
  ) {
    notFound();
  }

  const lines = invoice.lines.filter((l) => l.productId);

  const mainCurrency = await getMainCurrency();
  const [vendors, firstPage, onDraft] = await Promise.all([
    getVendorOptions(),
    getPurchasableProductPage({ page: 1 }),
    getProductsByIds(
      lines.map((l) => l.productId as string),
      "PURCHASE",
    ),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <Page>
      <DocumentBuilder
        kind="purchase"
        heading={{ title: t.editInvoiceTitle, subtitle: t.editInvoiceSubtitle }}
        parties={vendors}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        edit={editTargetOf(invoice, "invoice", mainCurrency, `/invoices/purchases/${invoice.id}`)}
      />
    </Page>
  );
}
