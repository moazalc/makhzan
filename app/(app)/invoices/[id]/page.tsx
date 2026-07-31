import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileText, MoreHorizontal, Pencil, Printer, Truck, Undo2 } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import {
  docDiscountAmountOf,
  getInvoiceDetailById,
  getPaymentAccounts,
  getDailyRates,
  getRefundableForCreditNote,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { InvoiceValidateButton } from "@/modules/invoices/components/invoice-validate-button";
import { PaymentDialog } from "@/modules/invoices/components/payment-dialog";
import { CreditNoteValidateDialog } from "@/modules/invoices/components/credit-note-validate-dialog";
import { RefundCreditNoteDialog } from "@/modules/invoices/components/refund-credit-note-dialog";
import { DataTable } from "@/components/data-table/data-table";
import { parseListParams } from "@/lib/list-params";
import { searchInvoiceLines } from "@/modules/invoices/line-search";
import { invoiceLineColumns } from "@/modules/invoices/invoice-line-columns";
import { creditNoteDisplayStatus } from "@/modules/invoices/credit-note-status";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { paymentDocTone } from "@/modules/invoices/status-tone";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

const n = (d: { toString(): string }) => Number(d.toString());

export default async function InvoiceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const invoice = await getInvoiceDetailById(id);
  if (!invoice) notFound();

  // The line table gets the catalog's own search + pagination, filtered and
  // paged in memory over the already-loaded lines (no allowlist → never sorts).
  const listParams = parseListParams(await searchParams, { sortable: [] });
  const filteredLines = searchInvoiceLines(invoice.lines, listParams.q);
  const lineStart = (listParams.page - 1) * listParams.pageSize;
  const pageLines = filteredLines.slice(lineStart, lineStart + listParams.pageSize);

  const user = await getCurrentUser();
  const canValidate = can(user, "invoices:validate");
  const canUpdate = can(user, "invoices:update");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.invoiceDetail;

  // A credit note is an Invoice row too, so this page renders both — the type
  // decides which chrome and which actions apply.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  // Derived from the lines, never stored — see `docDiscountAmountOf`.
  const docDiscount = docDiscountAmountOf(invoice);
  // A credit note's stored status stays VALIDATED; its chip tracks refund progress.
  const displayStatus = isCreditNote ? creditNoteDisplayStatus(invoice) : invoice.status;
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
  // Prefills the rate field when the chosen account is in another currency.
  const dailyRates = canUpdate && payable ? await getDailyRates() : {};

  // Refund: a validated SALE credit note against a paid invoice leaves the
  // customer in credit; `refundable` is how much cash can be handed back now.
  const canRefund =
    isCreditNote && invoice.direction === "SALE" && invoice.status === "VALIDATED";
  const refundable = canRefund ? await getRefundableForCreditNote(invoice.id) : "0";
  const showRefund = canUpdate && Number(refundable) > 0;
  const refundAccounts = showRefund ? await getPaymentAccounts(invoice.currency) : [];

  // A DRAFT credit note can still change its mind about whether the goods came
  // back, so the validate dialog gets the warehouse list. No product ids: only
  // the warehouse names are wanted, not per-product stock.
  const restockLines = isCreditNote ? invoice.lines.filter((l) => l.productId) : [];
  const creditWarehouses =
    isCreditNote && isDraft ? (await getWarehouseStockForProducts([])).warehouses : [];

  const dateFmt = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <div className="space-y-6">
      <Link
        href={isCreditNote ? "/invoices/credit-notes" : "/invoices"}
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
            <StatusBadge
              {...paymentDocTone(displayStatus)}
              label={dict.invoices.list.status[displayStatus]}
            />
            {isCreditNote ? (
              <>
                <Badge variant="destructive">{dict.invoices.creditNote.badge}</Badge>
                {/* The restock decision, stated on the document — it drives the
                    stock leg, so it shouldn't only exist inside the builder. */}
                {restockLines.length > 0 && (
                  <Badge variant={invoice.returnToStock ? "secondary" : "outline"}>
                    {invoice.returnToStock
                      ? dict.invoices.creditNote.stockBadge
                      : dict.invoices.creditNote.moneyOnlyBadge}
                  </Badge>
                )}
              </>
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
          {/* Secondary actions — real but not the expected next step. */}
          {canUpdate && isDraft && !isCreditNote && (
            <Link
              href={`/invoices/${invoice.id}/edit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Pencil />
              {dict.invoices.form.edit}
            </Link>
          )}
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

          {/* Primary — exactly one shows at a time: validate a draft, then pay
              (or, on a credit note, validate then refund). Teal marks it as the
              step the user is here to take. */}
          {isDraft &&
            canValidate &&
            (isCreditNote ? (
              <CreditNoteValidateDialog
                creditNoteId={invoice.id}
                returnToStock={invoice.returnToStock}
                isPurchase={false}
                warehouseId={restockLines.find((l) => l.warehouseId)?.warehouseId ?? null}
                warehouses={creditWarehouses}
                hasStockLines={restockLines.length > 0}
              />
            ) : (
              <InvoiceValidateButton invoiceId={invoice.id} />
            ))}
          {canUpdate && payable && (
            <PaymentDialog
              invoiceId={invoice.id}
              customerId={invoice.customerId}
              remaining={remaining.toString()}
              currency={invoice.currency}
              accounts={payAccounts}
              dailyRates={dailyRates}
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

          {/* Everything reachable but rarely the next move lives behind ⋯ so it
              never competes with the primary action. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="icon-sm" variant="ghost" aria-label={dict.common.more} />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {/* New tab: printing shouldn't cost the user their place. */}
              <DropdownMenuItem
                render={<Link href={`/invoices/${invoice.id}/print`} target="_blank" />}
              >
                <Printer />
                {dict.invoices.print.print}
              </DropdownMenuItem>
              {/* The إذن تسليم exists only once the goods have gone out. */}
              {invoice.delivery && (
                <DropdownMenuItem
                  render={
                    <Link
                      href={`/invoices/deliveries/${invoice.delivery.id}/print`}
                      target="_blank"
                    />
                  }
                >
                  <Truck />
                  {t.viewDelivery}
                </DropdownMenuItem>
              )}
              {invoice.orderId && (
                <DropdownMenuItem
                  render={<Link href={`/invoices/orders/${invoice.orderId}`} />}
                >
                  <FileText />
                  {t.viewOrder}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.customer} value={invoice.customer.name} />
        <Stat label={t.date} value={dateFmt(invoice.date)} />
        {/* Only when there IS a header discount — the row is derived, so it
            states the money the percentage actually took off the lines. */}
        {docDiscount.greaterThan(0) && (
          <Stat
            label={`${t.discount} (${invoice.discountPct.toString()}%)`}
            value={`−${formatMoney(docDiscount, invoice.currency, locale)}`}
          />
        )}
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
                  {/* Derived, not `c.status`: the stored status stays VALIDATED
                      for the life of a credit note, so the raw value would read
                      "Unpaid" here even after the refund was handed over. */}
                  <StatusBadge
                    {...paymentDocTone(creditNoteDisplayStatus(c))}
                    label={dict.invoices.list.status[creditNoteDisplayStatus(c)]}
                  />
                  <span className="tabular-nums text-destructive">
                    −{formatMoney(c.total, invoice.currency, locale)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DataTable
        columns={invoiceLineColumns(invoice.currency)}
        rows={pageLines}
        total={filteredLines.length}
        page={listParams.page}
        pageSize={listParams.pageSize}
        sort={null}
        searchValue={listParams.q}
        getRowId={(l) => l.id}
      />

      {invoice.allocations.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t.payments}</h2>
          <ul className="divide-y divide-foreground/5 rounded-lg ring-1 ring-foreground/10">
            {invoice.allocations.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="text-muted-foreground">{dateFmt(a.createdAt)}</span>
                <span className="tabular-nums text-success">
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
