import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getVendorOptions, getAllPaymentAccounts } from "@/modules/invoices/queries";
import { BulkPaymentForm } from "@/modules/invoices/components/bulk-payment-form";
import { guardPage } from "@/lib/rbac/guard";

// Pay one vendor across several of their open invoices — the mirror of the
// customer receipt screen, same component.
export default async function NewVendorPaymentPage() {
  await guardPage("invoices:read", "invoices:update");
  const [parties, accounts] = await Promise.all([getVendorOptions(), getAllPaymentAccounts()]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.bulkPayment;

  return (
    <div className="space-y-6">
      <Link
        href="/invoices/purchases"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.purchases.actions.back}
      </Link>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.titlePurchase}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitlePurchase}</p>
      </div>

      <BulkPaymentForm direction="PURCHASE" parties={parties} accounts={accounts} />
    </div>
  );
}
