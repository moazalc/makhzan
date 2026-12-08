import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, MoreHorizontal, Pencil, Printer, Truck, Undo2 } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate, formatMoney } from "@/lib/format";
import {
  docDiscountAmountOf,
  getCreditNoteRefunds,
  getInvoiceDetailById,
  getPaymentAccounts,
  getDailyRates,
  getDailyBankRate,
  getRefundableForCreditNote,
  getRefundFloorForCreditNote,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { InvoiceValidateButton } from "@/modules/invoices/components/invoice-validate-button";
import { PaymentDialog } from "@/modules/invoices/components/payment-dialog";
import { GiveDiscountDialog } from "@/modules/invoices/components/give-discount-dialog";
import { CreditNoteValidateDialog } from "@/modules/invoices/components/credit-note-validate-dialog";
import { ReturnsCard } from "@/modules/invoices/components/returns-card";
import { RefundCreditNoteDialog } from "@/modules/invoices/components/refund-credit-note-dialog";
import { CreditNoteDiscardButton } from "@/modules/invoices/components/credit-note-discard-button";
import { DataTable } from "@/components/data-table/data-table";
import { parseListParams } from "@/lib/list-params";
import {
  INVOICE_LINE_SORTABLE,
  filterInvoiceLines,
  invoiceLineFilters,
  invoiceLineTotals,
  sortInvoiceLines,
} from "@/modules/invoices/line-list";
import { parseFilters } from "@/components/data-table/parse-filters";
import { invoiceLineColumns } from "@/modules/invoices/invoice-line-columns";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import { settlementRows } from "@/modules/invoices/settlements";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { InvoiceSettlements } from "@/modules/invoices/components/invoice-settlements";
import { SettlementRatesToggle } from "@/modules/invoices/components/settlement-rates-toggle";
import { invoiceMoneyView, wantsBaseView } from "@/modules/invoices/money-view";
import { getBaseCurrency } from "@/lib/fx";
import { CurrencyToggle } from "@/components/ui/currency-toggle";
import { formatNumber } from "@/lib/format";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Page, PageHeader, PageRef, PageTab, PageTabs } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { VoucherSummary } from "@/modules/invoices/components/voucher-summary";
import { documentVouchers } from "@/modules/invoices/vouchers";
import { Banner } from "@/components/ui/banner";
import { ErrorBanner } from "@/components/ui/error-banner";
import { paymentDocTone, returnTone } from "@/modules/invoices/status-tone";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { getSettings } from "@/modules/settings/service";
import { getPartyBalanceSummary } from "@/modules/third-parties/queries";
import { dueState } from "@/modules/invoices/party-aging";
import { fill } from "@/components/dashboard/format";
import { SaleProgress, saleSteps } from "@/modules/invoices/components/sale-progress";
import { DueDateDialog } from "@/modules/invoices/components/due-date-dialog";
import { plannedDueDate } from "@/modules/invoices/service";

const n = (d: { toString(): string }) => Number(d.toString());

const LINE_PAGE_SIZES = [10, 20, 50] as const;

/**
 * The page's two bodies. The payments and credit notes used to stack above and
 * below the line list, so a settled invoice ran to two screens and the figures
 * scrolled out of sight. They're one screen each now, addressed by `?tab=`, so
 * a tab is shareable and survives a reload. Mirrors the vendor invoice page.
 */
type Tab = "lines" | "payments" | "documents";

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

  const sp = await searchParams;
  // The line table: search, brand/car filters, sort and totals, all in memory
  // over the already-loaded lines (modules/invoices/line-list.ts).
  //
  // Ten rows rather than the usual twenty: this page has to be READ, not
  // scrolled — the figures and the lines should sit in one screen together, and
  // twenty 52px rows on their own overflow it. A pager button is also a far
  // better instrument here than a scrollbar.
  const listParams = parseListParams(sp, {
    sortable: INVOICE_LINE_SORTABLE,
    pageSizeOptions: LINE_PAGE_SIZES,
  });
  const lineFilterDefs = invoiceLineFilters(invoice.lines);
  const lineFilters = parseFilters(sp, lineFilterDefs);
  const filteredLines = sortInvoiceLines(
    filterInvoiceLines(invoice.lines, {
      q: listParams.q,
      brand: lineFilters.brand.values,
      car: lineFilters.car.values,
    }),
    listParams.sort,
  );
  const lineTotals = invoiceLineTotals(filteredLines);
  const lineStart = (listParams.page - 1) * listParams.pageSize;
  const pageLines = filteredLines.slice(lineStart, lineStart + listParams.pageSize);

  const user = await getCurrentUser();
  const canValidate = can(user, "invoices:validate");
  const canUpdate = can(user, "invoices:update");
  const canDelete = can(user, "invoices:delete");
  const canDiscount = can(user, "invoices:discount");

  const locale = await getLocale();

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.invoices.invoiceDetail;
  const errorCode = typeof sp.error === "string" ? sp.error : undefined;
  const errorMsg = errorCode
    ? ((dict.invoices.errors as Record<string, string>)[errorCode] ?? errorCode)
    : undefined;

  // Which currency this page states its money in. A USD invoice can be read in
  // base without anything stored changing — the document's own frozen rate does
  // the restating (see modules/invoices/money-view). `money` is for figures that
  // only exist in document currency; `stated` is for a stored `*Base` twin,
  // which must never be run through the converter a second time.
  const view = invoiceMoneyView(invoice, await getBaseCurrency(), wantsBaseView(sp));
  const money = (v: Parameters<typeof view.m>[0]) =>
    formatMoney(view.m(v), view.currency, locale);
  const stated = (v: Parameters<typeof formatMoney>[0]) =>
    formatMoney(v, view.currency, locale);

  // A credit note is an Invoice row too, so this page renders both — the type
  // decides which chrome and which actions apply.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  // Derived from the lines, never stored — see `docDiscountAmountOf`.
  const docDiscount = docDiscountAmountOf(invoice);
  // A return's chip says what happened to its money; see returnStatus.
  const statusChip = isCreditNote
    ? { ...returnTone(returnStatus(invoice)), label: dict.invoices.creditNote.status[returnStatus(invoice)] }
    : { ...paymentDocTone(invoice.status), label: dict.invoices.list.status[invoice.status] };
  const validCredits = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const credited = validCredits.reduce((s, c) => s + Number(c.total), 0);
  // Cash already handed back on those notes. It is NOT part of `credited` — the
  // header states the notes' face value there — but it is part of the balance:
  // a credit note is a credit the party HOLDS, and refunding it in cash
  // extinguishes it. Without this term, selling 191, collecting 191, taking the
  // goods back and refunding the 191 left the invoice reading "191 in credit"
  // for ever, and the payments tab footing to 382 settled against a 191 total.
  const creditRefunded = validCredits.reduce((s, c) => s + Number(c.refundedAmount), 0);

  // Credit notes come off what's collectable, so they cap payment and delivery
  // the same way a part-payment does — but only for as long as the credit is
  // still outstanding. `invoiceRemaining` is the shared arithmetic (it is also
  // what aging and the banking settlement paths read), so this page cannot
  // drift from the rest of the system again.
  const remaining = invoiceRemaining(invoice);

  // The header figures, picked per view. In base these are the STORED totals —
  // paid and credited especially: a payment carries the rate of the day it was
  // made, so `paidAmountBase` is not `paidAmount × this document's rate`, and
  // that gap is exactly the exchange gain or loss. Restating it would erase it.
  const creditedBase = validCredits.reduce((s, c) => s + Number(c.totalBase), 0);
  const creditRefundedBase = validCredits.reduce(
    (s, c) => s + Number(c.refundedAmountBase),
    0,
  );
  const headline = view.showBase
    ? {
        subtotal: invoice.subtotalBase,
        tax: invoice.taxTotalBase,
        total: invoice.totalBase,
        paid: invoice.paidAmountBase,
        lateDiscount: invoice.lateDiscountBase,
        credited: creditedBase,
        creditRefunded: creditRefundedBase,
        remaining:
          Number(invoice.totalBase) -
          Number(invoice.paidAmountBase) -
          (isCreditNote ? 0 : Number(invoice.lateDiscountBase)) -
          creditedBase +
          creditRefundedBase,
        refunded: invoice.refundedAmountBase,
      }
    : {
        subtotal: invoice.subtotal,
        tax: invoice.taxTotal,
        total: invoice.total,
        paid: invoice.paidAmount,
        lateDiscount: invoice.lateDiscount,
        credited,
        creditRefunded,
        remaining,
        refunded: invoice.refundedAmount,
      };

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
  const dailyBankRate = canUpdate && payable ? await getDailyBankRate() : null;

  // Refund: a validated credit note against a paid invoice leaves the customer
  // in credit; `refundable` is how much cash can be handed back now.
  const canRefund = isCreditNote && invoice.status === "VALIDATED";
  const refundable = canRefund ? await getRefundableForCreditNote(invoice.id) : "0";
  const showRefund = canUpdate && Number(refundable) > 0;
  const refundAccounts = showRefund ? await getPaymentAccounts(invoice.currency) : [];
  // Bounds the dialog's date picker, so the days the service would refuse can't
  // be chosen in the first place.
  const refundFloorDate = showRefund ? await getRefundFloorForCreditNote(invoice.id) : null;

  // A DRAFT credit note can still change its mind about whether the goods came
  // back, so the validate dialog gets the warehouse list. No product ids: only
  // the warehouse names are wanted, not per-product stock. It also offers to
  // settle the credit in cash on the spot, which needs same-currency accounts.
  const restockLines = isCreditNote ? invoice.lines.filter((l) => l.productId) : [];
  // The dialog shows where each line goes back to rather than asking again, so
  // it needs the lines themselves, not just a count.
  const creditStockLines = restockLines.map((l) => ({
    id: l.id,
    description: l.description,
    quantity: l.quantity.toString(),
    warehouseId: l.warehouseId,
  }));
  const creditWarehouses =
    isCreditNote && isDraft ? (await getWarehouseStockForProducts([])).warehouses : [];
  const creditAccounts =
    isCreditNote && isDraft && canUpdate ? await getPaymentAccounts(invoice.currency) : [];

  const dateFmt = (d: Date) =>
    formatDate(d, { locale, calendar });

  // Cash handed back against THIS document, when this document is itself a
  // credit note. Not an allocation and not a relation — see listCreditNoteRefunds.
  const refunds = isCreditNote ? await getCreditNoteRefunds(invoice.id) : [];
  const settlements = settlementRows({
    direction: "SALE",
    allocations: invoice.allocations,
    creditNotes: invoice.creditNotes,
    refunds,
    discounts: isCreditNote ? [] : invoice.discounts,
    exchangeRate: invoice.exchangeRate,
  });
  // What the tab foots to, taken from the SAME figures the header states rather
  // than re-summed off the rows: a draft or cancelled credit note is listed but
  // does not count against the balance, and summing the table would quietly
  // include it.
  const settledTotal = isCreditNote
    ? Number(headline.refunded)
    : Number(headline.paid) +
      Number(headline.lateDiscount) +
      Number(headline.credited) -
      Number(headline.creditRefunded);
  const openTotal = isCreditNote
    ? Number(headline.total) - Number(headline.refunded)
    : Number(headline.remaining);
  // The rate/base columns, off by default (`?rates=1`). Only offered on a
  // document that isn't already in base — there is no second figure to show.
  const showRates = view.crossCurrency && (Array.isArray(sp.rates) ? sp.rates[0] : sp.rates) === "1";

  // The tab bar only exists when there is a second tab to go to, and each tab
  // only when it has something behind it. In practice anyone with
  // `invoices:update` now always sees at least `Items | Documents`, because they
  // can always add a file; a read-only viewer looking at a settlement-free
  // invoice with no files still gets no bar at all.
  const hasSettlements = settlements.length > 0;
  const docs = await getAttachmentsTab("Invoice", invoice.id);
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: Tab =
    rawTab === "payments" && hasSettlements
      ? "payments"
      : rawTab === "documents" && docs.show
        ? "documents"
        : "lines";
  // Carries the currency toggle across a tab switch. Without this, opening
  // Documents and coming back silently drops the reader out of the base-currency
  // view they had chosen — which matters now that switching tabs is routine.
  const tabHref = (next: Tab) =>
    `/invoices/${invoice.id}?tab=${next}${sp.cur === "base" ? "&cur=base" : ""}${
      showRates ? "&rates=1" : ""
    }`;

  // Settled-ness is read off the document-currency figure in both views: it is
  // the same fact either way, and `Decimal.isZero()` beats comparing a float.
  const settled = !isCreditNote && remaining.isZero();

  // --- When it falls due, and how far the sale has got ----------------------
  const settings = await getSettings();
  const now = new Date();
  const due =
    isCreditNote || isDraft || settled
      ? { kind: "none" as const }
      : dueState(invoice.dueDate?.toISOString() ?? null, settings.overdueInvoiceAlertDays, now);
  const s = dict.invoices.sale;
  const count = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 0 });
  const dueNote =
    due.kind === "late"
      ? fill(s.daysLate, { n: count(due.days) })
      : due.kind === "due"
        ? due.days === 0
          ? s.dueToday
          : fill(s.dueIn, { n: count(due.days) })
        : null;
  const canMoveDue =
    canUpdate && !isCreditNote && invoice.status !== "PAID" && invoice.status !== "CANCELLED";
  // A draft has no due date until validation stamps one from payment terms —
  // show that date now, so it can be seen and moved before it becomes a debt.
  const plannedDue =
    isDraft && !isCreditNote
      ? await plannedDueDate({ ...invoice, direction: "SALE" })
      : null;

  // What else this customer owes — the question behind "can I give them more
  // time on this one?". Credit-ledger data, so behind its own grant.
  const positions =
    !isCreditNote && can(user, "banking:read")
      ? await getPartyBalanceSummary(invoice.customerId)
      : null;
  const owed = positions?.receivable.find((p) => p.currency === invoice.currency) ?? null;

  const steps = isCreditNote
    ? null
    : saleSteps({
        order: invoice.order
          ? { id: invoice.order.id, ref: invoice.order.ref, status: invoice.order.status, date: invoice.date }
          : null,
        invoice: {
          id: invoice.id,
          label: invoice.number ?? invoice.ref,
          status: invoice.status,
          date: invoice.date,
          validatedAt: invoice.validatedAt,
          deliveredAt: invoice.delivery?.deliveredAt ?? null,
          total: invoice.total.toString(),
          paid: invoice.paidAmount.toString(),
          currency: invoice.currency,
          settled,
        },
        hasGoods: hasDeliverable,
        locale,
        calendar,
        t: s.progress,
      });

  // The arithmetic behind the headline total. It used to occupy four of the
  // strip's big cells, which gave "Tax 0.00" the same weight as the amount
  // still owed. It reads as one small line instead, in the order it happens.
  const breakdown = (
    <>
      <span>
        {t.subtotal}{" "}
        <span className="tabular-nums text-foreground">{stated(headline.subtotal)}</span>
      </span>
      {docDiscount.greaterThan(0) && (
        <span>
          {t.discount} ({invoice.discountPct.toString()}%){" "}
          <span className="tabular-nums text-foreground">−{money(docDiscount)}</span>
        </span>
      )}
      <span>
        {t.tax} <span className="tabular-nums text-foreground">{stated(headline.tax)}</span>
      </span>
      {!isCreditNote && Number(invoice.lateDiscount) > 0 && (
        <span>
          {t.lateDiscount}{" "}
          <span className="tabular-nums text-foreground">−{stated(headline.lateDiscount)}</span>
        </span>
      )}
      {credited > 0 && (
        <span>
          {dict.invoices.creditNote.credited}{" "}
          <span className="tabular-nums text-foreground">{stated(headline.credited)}</span>
        </span>
      )}
      {/* What has already been handed back is history; what is still owed to
          the customer is a headline figure and stays up there. */}
      {isCreditNote && invoice.direction === "SALE" && n(invoice.refundedAmount) > 0 && (
        <span>
          {dict.invoices.creditNote.refunded}{" "}
          <span className="tabular-nums text-foreground">{stated(headline.refunded)}</span>
        </span>
      )}
      {/* The rate that restated everything above, stated alongside it — the
          same courtesy the goods receipt pays, so the figures can be walked
          back to the document's own currency by hand. */}
      {view.showBase && (
        <span>
          {dict.common.rate} ({invoice.currency} → {view.base}){" "}
          <span className="tabular-nums text-foreground">
            ×{formatNumber(view.rate, locale, { maximumFractionDigits: 6 })}
          </span>
        </span>
      )}
    </>
  );

  // The invoice's own Returns card — see ReturnsCard. Refund room is asked per
  // return because each may only pay back the credit it opened itself.
  const canRefundReturns = canUpdate && !isCreditNote && validCredits.length > 0;
  const returnRows = isCreditNote
    ? []
    : await Promise.all(
        validCredits.map(async (c) => {
          const status = returnStatus(c);
          const owesBack = canRefundReturns && (status === "CREDIT" || status === "PARTLY_REFUNDED");
          return {
            id: c.id,
            label: c.number ?? c.ref,
            href: `/invoices/${c.id}`,
            date: dateFmt(c.date),
            items: c.lines.map((l) => `${l.description} ×${Number(l.quantity)}`).join(locale === "ar" ? "، " : ", "),
            returnToStock: c.returnToStock,
            total: c.total.toString(),
            status,
            refundable: owesBack ? await getRefundableForCreditNote(c.id) : "0",
            minDate: owesBack ? await getRefundFloorForCreditNote(c.id) : null,
          };
        }),
      );
  const returnAccounts = returnRows.some((r) => Number(r.refundable) > 0)
    ? await getPaymentAccounts(invoice.currency)
    : [];

  return (
    <Page>
      <ErrorBanner>{errorMsg}</ErrorBanner>
      <PageHeader
        // The number is the title; the customer moves to the line under it,
        // as a link — it used to be plain text in the title, a dead end.
        title={invoice.number ?? (isCreditNote ? dict.invoices.creditNote.title : `${t.title} ${invoice.ref}`)}
        breadcrumbs={[{ label: invoice.number ?? invoice.ref }]}
        badge={
          <>
            <StatusBadge
              {...statusChip}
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
            ) : null}
          </>
        }
        meta={
          <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 text-sm">
            <Link href={`/third-parties/${invoice.customerId}`} className="font-medium hover:underline">
              {invoice.customer.name}
            </Link>
            {owed && (
              <span className="text-muted-foreground">
                · {fill(s.owesTotal, { amount: formatMoney(owed.balance, owed.currency, locale) })}
              </span>
            )}
            {!isCreditNote && (
              <span className="flex items-center gap-1 text-muted-foreground">
                ·{" "}
                {plannedDue && !invoice.dueDate
                  ? fill(s.dueOnValidation, { date: dateFmt(plannedDue) })
                  : invoice.dueDate
                    ? fill(s.due, { date: dateFmt(invoice.dueDate) })
                    : s.noDue}
                {dueNote && (
                  <span className={cn(due.kind === "late" ? "font-medium text-destructive" : "")}>
                    ({dueNote})
                  </span>
                )}
                {canMoveDue && (
                  <DueDateDialog
                    invoiceId={invoice.id}
                    current={invoice.dueDate?.toISOString().slice(0, 10) ?? ""}
                    draft={isDraft}
                  />
                )}
              </span>
            )}
          </p>
          <PageRef>
            {invoice.ref} · {dateFmt(invoice.date)}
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
          </PageRef>
          </div>
        }
        actions={
          <>
          {/* Not an action — a view switch. Only on a document that isn't
              already in base, since otherwise there is nothing to switch to. */}
          {view.crossCurrency && (
            <CurrencyToggle
              label={dict.common.displayCurrency}
              docCurrency={invoice.currency}
              baseCurrency={view.base}
              showBase={view.showBase}
            />
          )}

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
          {/* Same rights as the return screen: it posts on confirm. */}
          {canValidate && can(user, "invoices:create") && canCredit && (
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
                stockLines={creditStockLines}
                warehouses={creditWarehouses}
                accounts={creditAccounts}
                currency={invoice.currency}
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
              dailyBankRate={dailyBankRate}
              canDiscount={canDiscount}
            />
          )}
          {canDiscount && payable && (
            <GiveDiscountDialog
              invoiceId={invoice.id}
              total={invoice.total.toString()}
              remaining={remaining.toString()}
              currency={invoice.currency}
            />
          )}
          {canUpdate && showRefund && (
            <RefundCreditNoteDialog
              creditNoteId={invoice.id}
              currency={invoice.currency}
              refundable={refundable}
              minDate={refundFloorDate}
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
              {/* A draft credit note is the one document here that can simply
                  be thrown away — and now must be able to be, because it holds
                  the units it claims until it is validated or discarded. */}
              {isCreditNote && isDraft && canDelete && (
                <CreditNoteDiscardButton creditNoteId={invoice.id} />
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          </>
        }
      />

      {/* Customer and date moved into the header — the customer was being
          stated twice, once in the title and again as a stat. What is left is
          the money, and only the three figures anyone opens this page for: what
          it came to, what has come in, what is still owed. The arithmetic that
          produced them reads underneath, small. */}
      {steps && (
        <div className="rounded-lg border bg-card px-4 py-3">
          <SaleProgress steps={steps} />
        </div>
      )}

      <SummaryStrip>
        <SummaryItem label={t.total} value={stated(headline.total)} />
        {!isCreditNote && (
          <>
            <SummaryItem label={t.paid} value={stated(headline.paid)} tone="success" />
            {/* A settled invoice used to state a grey `0.00`, which reads as a
                missing number rather than as good news. */}
            <SummaryItem
              label={t.remaining}
              value={stated(headline.remaining)}
              tone={settled ? "success" : due.kind === "late" ? "danger" : "warning"}
              hint={settled ? t.fullyPaid : (dueNote ?? undefined)}
            />
          </>
        )}
        <VoucherSummary vouchers={documentVouchers({ allocations: invoice.allocations, refunds })} />
        {/* On a credit note the one figure that demands action is what is still
            owed back to the customer. What has already gone back reads in the
            line underneath. */}
        {isCreditNote && invoice.direction === "SALE" && Number(refundable) > 0 && (
          <SummaryItem
            label={dict.invoices.creditNote.owedToCustomer}
            value={money(refundable)}
            tone="warning"
          />
        )}
      </SummaryStrip>

      {/* Snug under the strip: this is a footnote to the figures above, not the
          next section of the page. */}
      <div className="-mt-3 space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {breakdown}
        </p>
        {/* Why "paid" does not equal "total x rate" is the single most asked
            question about the base view, and the answer was set in grey 12px
            under a wall of figures. */}
        {view.showBase && <Banner tone="info">{dict.common.baseViewNote}</Banner>}
        {invoice.note && <p className="text-sm text-muted-foreground">{invoice.note}</p>}
      </div>

      {returnRows.length > 0 && (
        <ReturnsCard
          rows={returnRows}
          currency={invoice.currency}
          accounts={returnAccounts}
          canRefund={canRefundReturns}
          isPurchase={false}
        />
      )}

      {(hasSettlements || docs.show) && (
        <PageTabs>
          <PageTab href={tabHref("lines")} active={tab === "lines"}>
            {t.tabs.lines}
          </PageTab>
          {hasSettlements && (
            <PageTab href={tabHref("payments")} active={tab === "payments"}>
              {t.tabs.payments}
            </PageTab>
          )}
          {docs.show && (
            <PageTab
              href={tabHref("documents")}
              active={tab === "documents"}
              count={docs.count}
            >
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
      )}

      {tab === "lines" && (
        <DataTable
          columns={invoiceLineColumns(view)}
          rows={pageLines}
          total={filteredLines.length}
          page={listParams.page}
          pageSize={listParams.pageSize}
          pageSizeOptions={[...LINE_PAGE_SIZES]}
          sort={listParams.sort}
          searchValue={listParams.q}
          getRowId={(l) => l.id}
          filters={lineFilterDefs}
          export={{ resource: "invoice-lines", params: { invoiceId: invoice.id } }}
          totals={{
            qty: <span className="tabular-nums">{n(lineTotals.qty)}</span>,
            total: (
              <span className="tabular-nums">
                {formatMoney(view.m(lineTotals.total), view.currency, locale)}
              </span>
            ),
          }}
        />
      )}

      {tab === "payments" && (
        <InvoiceSettlements
          rows={settlements}
          direction="SALE"
          currency={view.currency}
          baseCurrency={view.base}
          showBase={view.showBase}
          showRates={showRates}
          settled={settledTotal}
          remaining={openTotal}
          undoDiscountsOf={canDiscount && !isCreditNote ? invoice.id : undefined}
          ratesToggle={
            view.crossCurrency && (
              <SettlementRatesToggle
                label={dict.invoices.settlement.showRates}
                checked={showRates}
              />
            )
          }
        />
      )}

      {/* The customer's stamped copy, and the signed delivery note that came
          back with the goods — the papers produced when a delivery is
          disputed. Renders itself away without `invoices:read`. */}
      {tab === "documents" && (
        <AttachmentsCard
          entityType="Invoice"
          entityId={invoice.id}
          revalidate={`/invoices/${invoice.id}`}
          chrome="bare"
        />
      )}
    </Page>
  );
}
