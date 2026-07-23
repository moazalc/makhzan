import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil, Printer, Truck, Undo2 } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import {
  getInvoiceById,
  getPaymentAccounts,
  getRefundableForCreditNote,
} from "@/modules/invoices/queries";
import { InvoiceValidateButton } from "@/modules/invoices/components/invoice-validate-button";
import { PaymentDialog } from "@/modules/invoices/components/payment-dialog";
import { CreditNoteValidateDialog } from "@/modules/invoices/components/credit-note-validate-dialog";
import { RefundCreditNoteDialog } from "@/modules/invoices/components/refund-credit-note-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS_VARIANT = {
  DRAFT: "outline",
  VALIDATED: "default",
  PARTIALLY_PAID: "secondary",
  PAID: "secondary",
  CANCELLED: "destructive",
} as const;

const n = (d: { toString(): string }) => Number(d.toString());

export default async function InvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice) notFound();

  const user = await getCurrentUser();
  const canValidate = can(user, "invoices:validate");
  const canUpdate = can(user, "invoices:update");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.invoiceDetail;

  // A credit note is an Invoice row too, so this page renders both — the type
  // decides which chrome and which actions apply.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  const validCredits = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const credited = validCredits.reduce((s, c) => s + Number(c.total), 0);

  // Credit notes come off what's collectable, so they cap payment and delivery
  // the same way a part-payment does.
  const remaining = validCredits.reduce(
    (s, c) => s.minus(c.total),
    invoice.total.minus(invoice.paidAmount),
  );
  const isDraft = invoice.status === "DRAFT";
  const payable =
    !isCreditNote &&
    (invoice.status === "VALIDATED" || invoice.status === "PARTIALLY_PAID") &&
    remaining.greaterThan(0);
  const hasDeliverable = invoice.lines.some((l) => l.productId);
  const canDeliver = !isCreditNote && !isDraft && !invoice.delivery && hasDeliverable;
  // Nothing to reverse on a draft or a void document, nor on a credit note.
  const canCredit =
    !isCreditNote &&
    !isDraft &&
    invoice.status !== "CANCELLED" &&
    credited < Number(invoice.total);

  const payAccounts = canUpdate && payable ? await getPaymentAccounts(invoice.currency) : [];

  // Refund: a validated SALE credit note against a paid invoice leaves the
  // customer in credit; `refundable` is how much cash can be handed back now.
  const canRefund =
    isCreditNote && invoice.direction === "SALE" && invoice.status === "VALIDATED";
  const refundable = canRefund ? await getRefundableForCreditNote(invoice.id) : "0";
  const showRefund = canUpdate && Number(refundable) > 0;
  const refundAccounts = showRefund ? await getPaymentAccounts(invoice.currency) : [];

  const dateFmt = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <div className="space-y-6">
      <Link
        href="/invoices"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.invoices.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {invoice.number ?? (isCreditNote ? dict.invoices.creditNote.title : t.title)} ·{" "}
              {invoice.customer.name}
            </h1>
            <Badge variant={STATUS_VARIANT[invoice.status]}>
              {dict.invoices.list.status[invoice.status]}
            </Badge>
            {isCreditNote ? (
              <Badge variant="destructive">{dict.invoices.creditNote.badge}</Badge>
            ) : invoice.delivery ? (
              <Badge variant="secondary">{t.delivered}</Badge>
            ) : (
              !isDraft && <Badge variant="outline">{t.notDelivered}</Badge>
            )}
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {invoice.ref}
            {/* On a credit note, the document it reverses is the thing you
                actually want to click through to. */}
            {invoice.credits && (
              <>
                {" · "}
                {dict.invoices.creditNote.credits}:{" "}
                <Link href={`/invoices/${invoice.credits.id}`} className="hover:underline">
                  {invoice.credits.number ?? invoice.credits.ref}
                </Link>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canUpdate && isDraft && !isCreditNote && (
            <Link
              href={`/invoices/${invoice.id}/edit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Pencil />
              {dict.invoices.form.edit}
            </Link>
          )}
          {isDraft &&
            canValidate &&
            (isCreditNote ? (
              <CreditNoteValidateDialog
                creditNoteId={invoice.id}
                returnToStock={invoice.returnToStock}
              />
            ) : (
              <InvoiceValidateButton invoiceId={invoice.id} />
            ))}
          {canUpdate && canCredit && (
            <Link
              href={`/invoices/${invoice.id}/credit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Undo2 />
              {dict.invoices.creditNote.create}
            </Link>
          )}
          {canUpdate && canDeliver && (
            <Link
              href={`/invoices/${invoice.id}/deliver`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Truck />
              {t.deliver}
            </Link>
          )}
          {canUpdate && payable && (
            <PaymentDialog
              invoiceId={invoice.id}
              customerId={invoice.customerId}
              remaining={remaining.toString()}
              accounts={payAccounts}
            />
          )}
          {canUpdate && showRefund && (
            <RefundCreditNoteDialog
              creditNoteId={invoice.id}
              currency={invoice.currency}
              refundable={refundable}
              accounts={refundAccounts}
            />
          )}
          {/* New tab: printing shouldn't cost the user their place in the app. */}
          <Link
            href={`/invoices/${invoice.id}/print`}
            target="_blank"
            className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
          >
            <Printer />
            {dict.invoices.print.print}
          </Link>
          {/* The إذن تسليم exists only once the goods have actually gone out. */}
          {invoice.delivery && (
            <Link
              href={`/invoices/deliveries/${invoice.delivery.id}/print`}
              target="_blank"
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Truck />
              {t.viewDelivery}
            </Link>
          )}
          {invoice.orderId && (
            <Link
              href={`/invoices/orders/${invoice.orderId}`}
              className={cn(buttonVariants({ size: "sm", variant: "ghost" }))}
            >
              {t.viewOrder}
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.customer} value={invoice.customer.name} />
        <Stat label={t.date} value={dateFmt(invoice.date)} />
        <Stat label={t.subtotal} value={formatMoney(invoice.subtotal, invoice.currency, locale)} />
        <Stat label={t.tax} value={formatMoney(invoice.taxTotal, invoice.currency, locale)} />
        <Stat label={t.total} value={formatMoney(invoice.total, invoice.currency, locale)} />
        {!isCreditNote && (
          <>
            <Stat label={t.paid} value={formatMoney(invoice.paidAmount, invoice.currency, locale)} />
            {credited > 0 && (
              <Stat
                label={dict.invoices.creditNote.credited}
                value={formatMoney(credited, invoice.currency, locale)}
              />
            )}
            <Stat label={t.remaining} value={formatMoney(remaining, invoice.currency, locale)} />
          </>
        )}
        {isCreditNote && invoice.direction === "SALE" && (
          <>
            {n(invoice.refundedAmount) > 0 && (
              <Stat
                label={dict.invoices.creditNote.refunded}
                value={formatMoney(invoice.refundedAmount, invoice.currency, locale)}
              />
            )}
            {Number(refundable) > 0 && (
              <Stat
                label={dict.invoices.creditNote.owedToCustomer}
                value={formatMoney(refundable, invoice.currency, locale)}
              />
            )}
          </>
        )}
      </div>

      {/* Credit notes raised against this invoice — several is normal when a
          return arrives in stages. */}
      {invoice.creditNotes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{dict.invoices.creditNote.listTitle}</h2>
          <ul className="divide-y divide-foreground/5 rounded-lg ring-1 ring-foreground/10">
            {invoice.creditNotes.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <Link href={`/invoices/${c.id}`} className="font-mono text-xs hover:underline">
                  {c.number ?? c.ref}
                </Link>
                <span className="flex items-center gap-3">
                  <Badge variant={c.status === "VALIDATED" ? "secondary" : "outline"}>
                    {dict.invoices.list.status[c.status]}
                  </Badge>
                  <span className="tabular-nums text-red-600 dark:text-red-500">
                    −{formatMoney(c.total, invoice.currency, locale)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.qty}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.price}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.discount}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.tax}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.total}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => (
              <tr key={l.id} className="border-t border-foreground/5">
                <td className="px-3 py-2">{l.description}</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.quantity)}</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.unitPrice, invoice.currency, locale)}
                </td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.discountPct)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.taxRate)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.lineTotal, invoice.currency, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {invoice.allocations.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t.payments}</h2>
          <ul className="divide-y divide-foreground/5 rounded-lg ring-1 ring-foreground/10">
            {invoice.allocations.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="text-muted-foreground">{dateFmt(a.createdAt)}</span>
                <span className="tabular-nums text-emerald-600 dark:text-emerald-500">
                  +{formatMoney(a.amount, invoice.currency, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {invoice.note && <p className="text-sm text-muted-foreground">{invoice.note}</p>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
