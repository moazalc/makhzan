import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getCustomerOptions,
  getInvoiceById,
  getProductsByIds,
  getSellableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { DocumentBuilder } from "@/modules/invoices/components/document-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";
import { editTargetOf } from "@/modules/invoices/edit-target";

export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  // Validating is what freezes an invoice; before that it's still a draft of a
  // document nobody has been shown. Credit notes have their own builder.
  if (
    !invoice ||
    invoice.status !== "DRAFT" ||
    invoice.direction !== "SALE" ||
    invoice.type !== "INVOICE"
  ) {
    notFound();
  }

  const lines = invoice.lines.filter((l) => l.productId);

  const mainCurrency = await getMainCurrency();
  const [customers, firstPage, onDraft] = await Promise.all([
    getCustomerOptions(),
    getSellableProductPage({ page: 1 }),
    getProductsByIds(
      lines.map((l) => l.productId as string),
      "SALE",
    ),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.form;

  return (
    <Page>
      <DocumentBuilder
        kind="sale"
        heading={{ title: t.editInvoiceTitle, subtitle: t.editInvoiceSubtitle }}
        parties={customers}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        edit={editTargetOf(invoice, "invoice", mainCurrency, `/invoices/${invoice.id}`)}
      />
    </Page>
  );
}
