import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getCostCategories,
  getInvoiceLandedCosts,
} from "@/modules/invoices/queries";
import { LandedCostBuilder } from "@/modules/invoices/components/landed-cost-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";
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
  // Landed costs belong to a real, agreed purchase: a draft has nothing agreed
  // yet and a credit note buys nothing. The detail page only links here when
  // both hold, so anything else arriving at this URL is no page at all.
  if (
    !invoice ||
    invoice.direction !== "PURCHASE" ||
    invoice.type !== "INVOICE" ||
    invoice.status === "DRAFT" ||
    invoice.status === "CANCELLED"
  )
    notFound();

  const categories = await getCostCategories();
  // Once the goods are in, a cost is still welcome but is dated today, so the
  // form shows the date instead of asking for one (books 3d).
  const received = (await getInvoiceLandedCosts(invoice.id))?.received ?? false;

  // The in-place category shortcut is a banking write, so it's offered only to
  // someone who could have made the category over there anyway.
  const canCreateCategory = can(await getCurrentUser(), "expenses:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.landedCosts;

  return (
    <Page width="full">
      <LandedCostBuilder
        heading={{ title: t.newTitle, subtitle: t.subtitle }}
        invoiceId={invoice.id}
        invoiceRef={invoice.vendorRef ?? invoice.ref}
        mainCurrency={await getMainCurrency()}
        invoiceNet={invoice.subtotalMain?.toString() ?? ""}
        perMain={await perMainRates()}
        categories={categories}
        canCreateCategory={canCreateCategory}
        backHref={`/invoices/purchases/${invoice.id}`}
        received={received}
        today={new Date().toISOString().slice(0, 10)}
      />
    </Page>
  );
}
