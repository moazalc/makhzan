import { getCellContext } from "@/components/data-table/context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronDown, Pencil, Phone, Plus, Wallet } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters, selectedValues, dateBounds } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import {
  getThirdPartyById,
  getStatement,
  getPartyBalanceSummary,
  getDiscounts,
} from "@/modules/third-parties/queries";
import {
  parseStatementUrl,
  parseStatementDate,
  statementQuery,
} from "@/modules/third-parties/statement-params";
import { PartyDiscountsCard } from "@/modules/third-parties/components/party-discounts";
import { PartyStatementView } from "@/modules/third-parties/components/party-statement";
import { StatementToolbar } from "@/modules/third-parties/components/statement-toolbar";
import {
  BalanceCard,
  ContactCard,
  HistoryCard,
  RecentCard,
  UnpaidCard,
  telHref,
  whatsappHref,
  type RecentItem,
} from "@/modules/third-parties/components/party-overview";
import { PartyLedgerDialog } from "@/modules/banking/components/party-ledger-dialog";
import { getAccountOptions, getPartyCashMovements } from "@/modules/banking/queries";
import {
  getInvoices,
  getOpenInvoices,
  getPartyDocuments,
  getPartyLastInvoiceDate,
  getPartySalesHistory,
  getVendorInvoices,
} from "@/modules/invoices/queries";
import { invoiceColumns } from "@/modules/invoices/invoice-columns";
import { vendorInvoiceColumns } from "@/modules/invoices/vendor-invoice-columns";
import { invoiceFilters } from "@/modules/invoices/filters";
import { INVOICE_SORTABLE } from "@/modules/invoices/service";
import { ageOpenInvoices } from "@/modules/invoices/party-aging";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import { paymentDocTone, returnTone } from "@/modules/invoices/status-tone";
import { getSettings } from "@/modules/settings/service";
import {
  archiveThirdPartyAction,
  restoreThirdPartyAction,
} from "@/modules/third-parties/actions";
import type { InvoiceStatus } from "@/lib/generated/prisma/client";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Page, PageHeader, PageTab, PageTabs } from "@/components/layout/page";
import { DetailColumns } from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { EntityActivity } from "@/modules/audit/components/entity-activity";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { AttachmentRollup } from "@/modules/attachments/components/attachment-rollup";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { getPartyLedgerDocuments } from "@/modules/banking/document-rollup";
import { guardPage } from "@/lib/rbac/guard";

/**
 * A customer or vendor. Redesigned 2026-09-22 around what people open it for:
 * how much is owed and how late, what they buy, doing something for them, and
 * how to reach them.
 *
 * - **Overview** (default): balance with its aging and last payment, the
 *   unpaid invoices behind it, 12 months of history and a recent timeline; the
 *   contact card and notes in the sidebar.
 * - **Invoices**: the invoice register, narrowed to this party.
 * - **Statement**, **Documents**: the ledger and the paper behind it.
 * - **Activity log**: the audit trail, which used to take the sidebar.
 *
 * The page adapts to the party's role: a vendor's page speaks of purchases
 * and paying, a customer's of sales and receiving, one that is both gets both.
 *
 * Every fetch is gated on the permission its service enforces — those services
 * THROW, and `?tab=` is user-typable, so the check must come before the call.
 */
export default async function ThirdPartyDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("third-parties:read");
  const { id } = await params;
  const raw = await searchParams;
  const record = await getThirdPartyById(id);
  if (!record) notFound();

  const [user, locale, calendar, settings] = await Promise.all([
    getCurrentUser(),
    getLocale(),
    getCalendar(),
    getSettings(),
  ]);
  const dict = await getDictionary(locale);
  const t = dict.thirdParties;
  const o = t.overview;

  const canEdit = can(user, "third-parties:update");
  const canArchive = can(user, "third-parties:archive");
  // The statement, balances and cash movements are ledger data: banking:read.
  const canReadCredit = can(user, "banking:read");
  const canReadInvoices = can(user, "invoices:read");
  const canReadSales = canReadInvoices && can(user, "reports:sales");
  const canCreateOrder = canReadInvoices && can(user, "invoices:create");
  const canTakePayment = canReadInvoices && can(user, "invoices:update");
  const canReadLog = can(user, "audit:read");
  // Writing to this party's ledger by hand needs the banking permission as well
  // as sight of the ledger it lands in.
  const canManualEntry = canReadCredit && can(user, "banking:manual-entry");
  const canAdjust = canReadCredit && can(user, "banking:adjust");

  const isCustomer = record.isCustomer;
  const isVendor = record.isVendor;
  const isVendorOnly = isVendor && !isCustomer;
  // The side the page leads with. A party that is both is read as a customer
  // first — that is where the money comes from — with purchases one click away.
  const primary: "SALE" | "PURCHASE" = isVendorOnly ? "PURCHASE" : "SALE";

  const docs = await getAttachmentsTab("ThirdParty", record.id);
  const showDocsTab = docs.show || canReadCredit;

  const requested = typeof raw.tab === "string" ? raw.tab : "overview";
  const tab =
    requested === "statement" && canReadCredit
      ? "statement"
      : requested === "invoices" && canReadInvoices
        ? "invoices"
        : requested === "documents" && showDocsTab
          ? "documents"
          : requested === "log" && canReadLog
            ? "log"
            : "overview";

  const displayName = record.displayName ?? record.name;
  const archived = record.status === "ARCHIVED";
  const base = `/third-parties/${record.id}`;
  const now = new Date();

  // --- Overview data --------------------------------------------------------
  const overview = tab === "overview";
  const historyDirection: "sale" | "purchase" =
    isCustomer && isVendor
      ? raw.hist === "purchase"
        ? "purchase"
        : "sale"
      : primary === "SALE"
        ? "sale"
        : "purchase";

  const [
    positions,
    cashMovements,
    unpaidSale,
    unpaidPurchase,
    history,
    lastInvoiceDate,
    partyDocs,
    accounts,
  ] = await Promise.all([
    overview && canReadCredit ? getPartyBalanceSummary(record.id) : null,
    overview && canReadCredit ? getPartyCashMovements(record.id, 8) : null,
    overview && canReadInvoices && isCustomer ? getOpenInvoices(record.id, "SALE") : null,
    overview && canReadInvoices && isVendor ? getOpenInvoices(record.id, "PURCHASE") : null,
    overview && canReadSales ? getPartySalesHistory(record.id, historyDirection) : null,
    overview && canReadInvoices
      ? getPartyLastInvoiceDate(record.id, historyDirection === "sale" ? "SALE" : "PURCHASE")
      : null,
    overview && canReadInvoices ? getPartyDocuments(record.id, 8) : null,
    // Only fetched when the control that needs it will render.
    canManualEntry ? getAccountOptions() : [],
  ]);

  // "Last payment" is money moving the way this party normally pays: in from a
  // customer, out to a vendor, either for one who is both. The sign is the
  // direction, as on a voucher.
  const lastPaymentRow = cashMovements?.find((m) =>
    isCustomer && isVendor ? true : isVendorOnly ? m.amountDelta.isNegative() : m.amountDelta.greaterThan(0),
  );
  const lastPayment = lastPaymentRow
    ? {
        paidOut: lastPaymentRow.amountDelta.isNegative(),
        amount: lastPaymentRow.amountDelta.abs(),
        main: lastPaymentRow.amountDeltaMain?.abs() ?? null,
        currency: lastPaymentRow.account.currency,
        date: lastPaymentRow.valueDate,
      }
    : null;
  const primaryUnpaid = primary === "SALE" ? unpaidSale : unpaidPurchase;
  const aging = ageOpenInvoices(primaryUnpaid ?? [], settings.overdueInvoiceAlertDays, now);

  const statusLabel = (s: string) =>
    (dict.invoices.list.status as Record<string, string>)[s] ?? s;
  const recent: RecentItem[] = [
    ...(partyDocs?.invoices ?? []).map((inv): RecentItem => {
      const sale = inv.direction === "SALE";
      const credit = inv.type === "CREDIT_NOTE";
      return {
        id: inv.id,
        kind: credit ? "creditNote" : sale ? "invoice" : "purchaseInvoice",
        ref: (sale ? inv.number : inv.vendorRef) ?? inv.ref,
        href: sale ? `/invoices/${inv.id}` : `/invoices/purchases/${inv.id}`,
        // A sale brings money in, a credit note on it sends money back.
        flow: sale !== credit ? "in" : "out",
        amount: inv.total.toString(),
        main: inv.totalMain?.toString() ?? null,
        currency: inv.currency,
        date: inv.date,
        status: credit
          ? { ...returnTone(returnStatus(inv)), label: dict.invoices.creditNote.status[returnStatus(inv)] }
          : { ...paymentDocTone(inv.status), label: statusLabel(inv.status) },
      };
    }),
    ...(partyDocs?.orders ?? []).map(
      (order): RecentItem => ({
        id: order.id,
        kind: order.direction === "SALE" ? "saleOrder" : "purchaseOrder",
        ref: order.ref,
        href:
          order.direction === "SALE"
            ? `/invoices/orders/${order.id}`
            : `/invoices/purchases/orders/${order.id}`,
        flow: null,
        amount: null,
        main: null,
        currency: order.currency,
        date: order.date,
      }),
    ),
    ...(cashMovements ?? []).map(
      (m): RecentItem => ({
        id: m.id,
        kind: m.amountDelta.greaterThan(0) ? "received" : "paid",
        ref: m.ref ?? "",
        href: `/banking/${m.account.id}`,
        flow: m.amountDelta.greaterThan(0) ? "in" : "out",
        amount: m.amountDelta.abs().toString(),
        main: m.amountDeltaMain?.abs().toString() ?? null,
        currency: m.account.currency,
        date: m.valueDate,
      }),
    ),
  ]
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, 8);

  // --- Invoices tab ------------------------------------------------------------
  const invoiceDirection: "SALE" | "PURCHASE" =
    isCustomer && isVendor ? (raw.dir === "purchase" ? "PURCHASE" : "SALE") : primary;
  let invoiceList: Awaited<ReturnType<typeof getInvoices>> | null = null;
  let listParams: ReturnType<typeof parseListParams> | null = null;
  if (tab === "invoices") {
    listParams = parseListParams(raw, {
      sortable: INVOICE_SORTABLE,
      defaultSort: { field: "createdAt", dir: "desc" },
    });
    const filters = parseFilters(raw, invoiceFilters);
    const { from, to } = dateBounds(filters.date);
    const query = {
      ...listParams,
      status: selectedValues<InvoiceStatus>(filters.status),
      dateFrom: from,
      dateTo: to,
      customerId: record.id,
    };
    invoiceList =
      invoiceDirection === "SALE" ? await getInvoices(query) : await getVendorInvoices(query);
  }

  // --- Statement tab (unchanged data, redesigned view) ---------------------------
  const url = parseStatementUrl(raw);
  const statement =
    tab === "statement" ? await getStatement(statementQuery(record.id, url)) : null;
  // Invoice data, so `invoices:read` — separate from the statement's banking:read.
  const discounts =
    tab === "statement" && canReadInvoices
      ? await getDiscounts({
          partyId: record.id,
          // Mirrors `statementQuery` — the card narrows with the same toolbar.
          from: parseStatementDate(url.from),
          to: parseStatementDate(url.to),
          currency: url.currency ? [url.currency] : undefined,
          direction: url.direction || null,
        })
      : null;

  // --- Documents tab ------------------------------------------------------------
  const ledgerDocs =
    tab === "documents" && canReadCredit
      ? await getPartyLedgerDocuments(record.id, locale, calendar)
      : null;

  // --- Header -------------------------------------------------------------------
  const newItems = [
    canCreateOrder && isCustomer && {
      href: `/invoices/orders/new?party=${record.id}`,
      label: o.newSaleOrder,
    },
    canCreateOrder && isVendor && {
      href: `/invoices/purchases/orders/new?party=${record.id}`,
      label: o.newPurchaseOrder,
    },
  ].filter((item): item is { href: string; label: string } => Boolean(item));

  const contactLine = (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      <span className="font-mono">{record.code}</span>
      {(record.mobile || record.phone) && (
        <a
          href={telHref((record.mobile || record.phone)!)}
          className="inline-flex items-center gap-1.5 hover:text-foreground"
          dir="ltr"
        >
          <Phone className="size-3.5" />
          {record.mobile || record.phone}
        </a>
      )}
      {record.mobile && (
        <a
          href={whatsappHref(record.mobile)}
          target="_blank"
          rel="noreferrer"
          className="text-success hover:underline"
        >
          {o.whatsapp}
        </a>
      )}
      {record.city && <bdi>{record.city}</bdi>}
    </span>
  );

  const ctx = await getCellContext();

  return (
    <Page>
      <PageHeader
        title={displayName}
        breadcrumbs={[{ label: displayName }]}
        badge={
          <span className="flex flex-wrap items-center gap-1.5">
            {isCustomer && <Badge>{t.role.customer}</Badge>}
            {isVendor && <Badge variant="outline">{t.role.vendor}</Badge>}
            <StatusBadge
              tone={archived ? "neutral" : "success"}
              label={archived ? t.status.archived : t.status.active}
              strike={archived}
            />
          </span>
        }
        meta={contactLine}
        actions={
          <>
            {/* Rare and admin-ish first, and quiet: the everyday actions are
                the filled buttons at the end. */}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveThirdPartyAction.bind(null, record.id)}
                tone="destructive"
                title={dict.common.archiveTitle}
                body={dict.common.archiveBody}
                confirmLabel={t.actions.archive}
                trigger={{
                  label: t.actions.archive,
                  variant: "ghost",
                  size: "sm",
                  className: "text-muted-foreground",
                }}
              />
            )}
            {canArchive && archived && (
              <form action={restoreThirdPartyAction.bind(null, record.id)}>
                <SubmitButton size="sm" variant="outline">
                  {t.actions.restore}
                </SubmitButton>
              </form>
            )}
            {canEdit && (
              <Link
                href={`${base}/edit`}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {(canManualEntry || canAdjust) && (
              <PartyLedgerDialog
                partyId={record.id}
                partyName={record.name}
                accounts={accounts}
                canManualEntry={canManualEntry}
                canAdjust={canAdjust}
              />
            )}
            {newItems.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
                  <Plus />
                  {o.newMenu}
                  <ChevronDown className="opacity-70" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {newItems.map((item) => (
                    <DropdownMenuItem key={item.href} render={<Link href={item.href} />}>
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {canTakePayment && isVendor && (
              <Link
                href={`/invoices/purchases/payments/new?party=${record.id}`}
                className={cn(buttonVariants({ size: "sm", variant: isCustomer ? "outline" : "default" }))}
              >
                <Wallet />
                {o.pay}
              </Link>
            )}
            {canTakePayment && isCustomer && (
              <Link
                href={`/invoices/payments/new?party=${record.id}`}
                className={cn(buttonVariants({ size: "sm" }))}
              >
                <Wallet />
                {o.receivePayment}
              </Link>
            )}
          </>
        }
      />

      <PageTabs>
        <PageTab href={base} active={tab === "overview"}>
          {t.tabs.overview}
        </PageTab>
        {canReadInvoices && (
          <PageTab href={`${base}?tab=invoices`} active={tab === "invoices"}>
            {t.tabs.invoices}
          </PageTab>
        )}
        {canReadCredit && (
          <PageTab href={`${base}?tab=statement`} active={tab === "statement"}>
            {t.tabs.statement}
          </PageTab>
        )}
        {showDocsTab && (
          <PageTab href={`${base}?tab=documents`} active={tab === "documents"} count={docs.count}>
            {dict.common.tabs.documents}
          </PageTab>
        )}
        {canReadLog && (
          <PageTab href={`${base}?tab=log`} active={tab === "log"}>
            {t.tabs.log}
          </PageTab>
        )}
      </PageTabs>

      {tab === "overview" && (
        <DetailColumns
          main={
            <>
              {positions && (
                <BalanceCard
                  summary={positions}
                  aging={aging}
                  lastPayment={lastPayment}
                  isVendorOnly={isVendorOnly}
                  now={now}
                  ctx={ctx}
                  t={t}
                />
              )}
              {unpaidSale && (
                <UnpaidCard
                  title={o.unpaid}
                  rows={unpaidSale}
                  hrefFor={(invoiceId) => `/invoices/${invoiceId}`}
                  viewAllHref={`${base}?tab=invoices`}
                  graceDays={settings.overdueInvoiceAlertDays}
                  now={now}
                  ctx={ctx}
                  calendar={calendar}
                  t={o}
                />
              )}
              {unpaidPurchase && (
                <UnpaidCard
                  title={o.unpaidToThem}
                  rows={unpaidPurchase}
                  hrefFor={(invoiceId) => `/invoices/purchases/${invoiceId}`}
                  viewAllHref={`${base}?tab=invoices${isCustomer ? "&dir=purchase" : ""}`}
                  graceDays={settings.overdueInvoiceAlertDays}
                  now={now}
                  ctx={ctx}
                  calendar={calendar}
                  t={o}
                />
              )}
              {history && (
                <HistoryCard
                  history={history}
                  lastInvoiceDate={lastInvoiceDate}
                  direction={historyDirection}
                  toggle={
                    isCustomer && isVendor ? (
                      <DirectionToggle
                        base={base}
                        param="hist"
                        current={historyDirection}
                        labels={{ sale: o.sales, purchase: o.purchases }}
                      />
                    ) : undefined
                  }
                  reportHref={`/reports/sales-margin?by=month&period=last-12-months${
                    historyDirection === "purchase" ? "&direction=purchase" : ""
                  }`}
                  now={now}
                  locale={locale}
                  t={o}
                />
              )}
              {partyDocs && (
                <RecentCard items={recent} ctx={ctx} calendar={calendar} t={o} />
              )}
            </>
          }
          aside={<ContactCard record={record} locale={locale} t={t} />}
        />
      )}

      {tab === "invoices" && invoiceList && listParams && (
        <div className="space-y-4">
          {isCustomer && isVendor && (
            <DirectionToggle
              base={`${base}?tab=invoices`}
              param="dir"
              current={invoiceDirection === "SALE" ? "sale" : "purchase"}
              labels={{ sale: o.sales, purchase: o.purchases }}
            />
          )}
          <DataTable
            columns={invoiceDirection === "SALE" ? invoiceColumns : vendorInvoiceColumns}
            rows={invoiceList.rows}
            total={invoiceList.total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
            getRowHref={(row) =>
              invoiceDirection === "SALE" ? `/invoices/${row.id}` : `/invoices/purchases/${row.id}`
            }
            filters={invoiceFilters}
          />
        </div>
      )}

      {tab === "statement" && statement && (
        <div className="space-y-6">
          <StatementToolbar
            partyId={record.id}
            url={url}
            currencies={statement.currencies}
            labels={t.statement.toolbar}
          />
          <PartyStatementView
            statement={statement}
            showRates={url.showRates}
            showLinks={url.showLinks}
            showNotes={url.showNotes}
            perMain={ctx.perMain}
            partyHref={base}
            locale={locale}
            calendar={calendar}
            dict={dict}
          />
          {discounts && (
            <PartyDiscountsCard discounts={discounts} ctx={ctx} t={t.statement.discounts} />
          )}
        </div>
      )}

      {tab === "documents" && (
        <div className="space-y-6">
          {/* The party's own paperwork: commercial registration, tax card, the
              signed price agreement. */}
          <AttachmentsCard
            entityType="ThirdParty"
            entityId={record.id}
            revalidate={base}
            chrome="bare"
          />
          {/* The paper behind their ledger. Gated on banking:read exactly as the
              statement is: without it the Documents tab would be a side door
              into the credit ledger for someone who cannot see the statement. */}
          {canReadCredit && (
            <AttachmentRollup
              groups={ledgerDocs ?? []}
              title={t.statement.ledgerDocuments}
              emptyLabel={t.statement.noLedgerDocuments}
            />
          )}
        </div>
      )}

      {tab === "log" && <EntityActivity entityType="ThirdParty" entityId={record.id} take={100} />}
    </Page>
  );
}

/** Sales / Purchases, for a party that is both. A pair of links: the choice is in the URL. */
function DirectionToggle({
  base,
  param,
  current,
  labels,
}: {
  base: string;
  param: string;
  current: "sale" | "purchase";
  labels: { sale: string; purchase: string };
}) {
  const join = base.includes("?") ? "&" : "?";
  return (
    <span className="inline-flex rounded-full border p-0.5 text-sm">
      {(["sale", "purchase"] as const).map((value) => (
        <Link
          key={value}
          href={value === "sale" ? base : `${base}${join}${param}=purchase`}
          scroll={false}
          aria-current={current === value ? "page" : undefined}
          className={cn(
            "rounded-full px-3 py-1 transition-colors",
            current === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {labels[value]}
        </Link>
      ))}
    </span>
  );
}
