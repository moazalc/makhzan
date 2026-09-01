import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { countryName } from "@/lib/countries";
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
import {
  PartyStatementView,
  StatementSummaryCard,
} from "@/modules/third-parties/components/party-statement";
import { StatementToolbar } from "@/modules/third-parties/components/statement-toolbar";
import { PartyLedgerDialog } from "@/modules/banking/components/party-ledger-dialog";
import { getAccountOptions } from "@/modules/banking/queries";
import {
  archiveThirdPartyAction,
  restoreThirdPartyAction,
} from "@/modules/third-parties/actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import {
  DetailColumns,
  DetailGrid,
  DetailRow,
  DetailValue,
  SectionCard,
} from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { EntityActivity } from "@/modules/audit/components/entity-activity";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { AttachmentRollup } from "@/modules/attachments/components/attachment-rollup";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { getPartyLedgerDocuments } from "@/modules/banking/document-rollup";
import { guardPage } from "@/lib/rbac/guard";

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

  const user = await getCurrentUser();
  const canEdit = can(user, "third-parties:update");
  const canArchive = can(user, "third-parties:archive");
  // The statement is credit-ledger data, so it needs banking:read. The service
  // enforces it too; this decides whether the tab is offered and, crucially,
  // whether the fetch runs at all — `?tab=statement` is user-typable, and
  // without this a third-parties-only viewer would trip the service's throw
  // instead of just seeing the details tab.
  const canReadCredit = can(user, "banking:read");
  // Writing to this party's ledger by hand needs the banking permission as well
  // as sight of the ledger it lands in. The two keys are separate because an
  // adjustment asserts a number with no document behind it, while a receipt
  // records money that really moved.
  const canManualEntry = canReadCredit && can(user, "banking:manual-entry");
  const canAdjust = canReadCredit && can(user, "banking:adjust");
  // Only fetched when the control that needs it will actually render.
  const accounts = canManualEntry ? await getAccountOptions() : [];
  const docs = await getAttachmentsTab("ThirdParty", record.id);
  // The tab now has TWO sections, so it is offered when either has something to
  // show. `canReadCredit` stands in for the ledger half without counting it:
  // that count needs the rollup query, and paying for it on every render of the
  // details tab to decide a badge would be the most expensive thing on the
  // page. The badge therefore counts the party's OWN files — which is what
  // `getAttachmentsTab` measures and what the section above the fold shows.
  const showDocsTab = docs.show || canReadCredit;
  const tab =
    raw.tab === "statement" && canReadCredit
      ? "statement"
      : raw.tab === "documents" && showDocsTab
        ? "documents"
        : "details";

  const locale = await getLocale();

  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.thirdParties;
  const displayName = record.displayName ?? record.name;
  const archived = record.status === "ARCHIVED";

  // Parsed by the shared reader, which the export loader and the print route
  // also use — the three must agree on what a given URL means.
  const url = parseStatementUrl(raw);
  const statement =
    tab === "statement" ? await getStatement(statementQuery(record.id, url)) : null;

  // Discounts given/received, beside the statement and over the same period.
  // Invoice data, so it needs `invoices:read` — a separate permission from the
  // statement's `banking:read`, and separately gated for the same reason: the
  // query enforces and throws. Someone with banking but not invoices sees the
  // statement without this card.
  const discounts =
    tab === "statement" && can(user, "invoices:read")
      ? await getDiscounts({
          partyId: record.id,
          // Mirrors `statementQuery` — the card reads the same toolbar as the
          // blocks above it, so it must narrow with them or the screen
          // contradicts itself.
          from: parseStatementDate(url.from),
          to: parseStatementDate(url.to),
          currency: url.currency ? [url.currency] : undefined,
          direction: url.direction || null,
        })
      : null;

  // The outstanding position, on the details tab: "do they owe us anything" is
  // the first thing anyone opening a party wants, and it used to cost a trip to
  // the statement tab. Gated on `canReadCredit` for the same reason the fetch
  // above is — `getPartyPositions` enforces `banking:read` and THROWS, so a
  // third-parties-only viewer would 500 on the details page rather than simply
  // not see this card.
  const positions =
    tab === "details" && canReadCredit ? await getPartyBalanceSummary(record.id) : null;

  // The آجل ledger's paperwork, for the Documents tab. Same `canReadCredit`
  // gate as the statement, and only fetched for the tab that renders it.
  const ledgerDocs =
    tab === "documents" && canReadCredit
      ? await getPartyLedgerDocuments(record.id, locale, calendar)
      : null;

  return (
    // No summary strip: the figures worth showing are the outstanding balances,
    // and they are per (currency, direction) — a shape a fixed KPI band cannot
    // hold without either totalling currencies together or leaving empty cells.
    // They get their own card at the top of the details column instead.
    <Page>
      <PageHeader
        title={displayName}
        breadcrumbs={[{ label: displayName }]}
        badge={
          <StatusBadge
            tone={archived ? "neutral" : "success"}
            label={archived ? t.status.archived : t.status.active}
            strike={archived}
          />
        }
        meta={<PageRef>{record.code}</PageRef>}
        actions={
          <>
            {(canManualEntry || canAdjust) && (
              <PartyLedgerDialog
                partyId={record.id}
                partyName={record.name}
                accounts={accounts}
                canManualEntry={canManualEntry}
                canAdjust={canAdjust}
              />
            )}
            {canEdit && (
              <Link
                href={`/third-parties/${record.id}/edit`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveThirdPartyAction.bind(null, record.id)}
                tone="destructive"
                title={dict.common.archiveTitle}
                body={dict.common.archiveBody}
                confirmLabel={t.actions.archive}
              >
                <Button variant="outline" size="sm">
                  {t.actions.archive}
                </Button>
              </ConfirmAction>
            )}
            {canArchive && archived && (
              <form action={restoreThirdPartyAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
          </>
        }
      />

      {/* Only offered when there is a second thing to look at. A viewer without
          banking:read sees the details page exactly as it was. */}
      {(canReadCredit || showDocsTab) && (
        <PageTabs>
          <PageTab href={`/third-parties/${record.id}`} active={tab === "details"}>
            {t.tabs.details}
          </PageTab>
          {canReadCredit && (
            <PageTab
              href={`/third-parties/${record.id}?tab=statement`}
              active={tab === "statement"}
            >
              {t.tabs.statement}
            </PageTab>
          )}
          {showDocsTab && (
            <PageTab
              href={`/third-parties/${record.id}?tab=documents`}
              active={tab === "documents"}
              count={docs.count}
            >
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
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
            partyHref={`/third-parties/${record.id}`}
            locale={locale}
            calendar={calendar}
            dict={dict}
          />
          {discounts && (
            <PartyDiscountsCard
              discounts={discounts}
              locale={locale}
              t={t.statement.discounts}
            />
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
            revalidate={`/third-parties/${record.id}`}
            chrome="bare"
          />
          {/* The paper behind their ledger — receipts, deposit slips, the
              reconciliation an opening balance was agreed from.

              Gated on `banking:read`, exactly as the statement tab is, and for
              the reason that matters here: `?tab=documents` is user-typable,
              and this section is banking data reached from a page a
              third-parties-only viewer is entitled to open. Without the gate
              the Documents tab would be a side door into the credit ledger for
              someone who cannot see the statement it comes from. The query
              enforces it too and THROWS, so the check has to happen before the
              call, not around the render. */}
          {canReadCredit && (
            <AttachmentRollup
              groups={ledgerDocs ?? []}
              title={t.statement.ledgerDocuments}
              emptyLabel={t.statement.noLedgerDocuments}
            />
          )}
        </div>
      )}

      {tab === "details" && (
      <DetailColumns
        main={
          <>
            {positions && (
              <StatementSummaryCard
                summary={positions}
                title={t.statement.currentBalance}
                emptyLabel={t.statement.nothingOutstanding}
                locale={locale} calendar={calendar}
                t={t.statement}
              />
            )}

            <SectionCard title={t.sections.identity}>
              <DetailGrid>
                <DetailRow label={t.fields.kind}>
                  {record.kind === "COMPANY" ? t.kind.company : t.kind.individual}
                </DetailRow>
                <DetailRow label={t.fields.roles}>
                  <span className="flex gap-1">
                    {record.isCustomer && <Badge>{t.role.customer}</Badge>}
                    {record.isVendor && (
                      <Badge variant="outline">{t.role.vendor}</Badge>
                    )}
                  </span>
                </DetailRow>
                <DetailValue label={t.fields.name} value={record.name} />
                <DetailValue label={t.fields.currency} value={record.currency} />
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.contact}>
              <DetailGrid>
                <DetailValue label={t.fields.email} value={record.email} />
                <DetailValue label={t.fields.phone} value={record.phone} />
                <DetailValue label={t.fields.mobile} value={record.mobile} />
                <DetailValue label={t.fields.website} value={record.website} />
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.address}>
              <DetailGrid>
                <DetailValue
                  label={t.fields.addressLine1}
                  value={record.addressLine1}
                />
                <DetailValue
                  label={t.fields.addressLine2}
                  value={record.addressLine2}
                />
                <DetailValue label={t.fields.city} value={record.city} />
                <DetailValue label={t.fields.state} value={record.state} />
                <DetailValue
                  label={t.fields.postalCode}
                  value={record.postalCode}
                />
                <DetailValue
                  label={t.fields.country}
                  value={countryName(record.country, locale) || null}
                />
              </DetailGrid>
            </SectionCard>

            {(record.notePublic || record.notePrivate) && (
              <SectionCard title={t.sections.notes}>
                <DetailGrid columns={1}>
                  <DetailValue
                    label={t.fields.notePublic}
                    value={record.notePublic}
                  />
                  <DetailValue
                    label={t.fields.notePrivate}
                    value={record.notePrivate}
                  />
                </DetailGrid>
              </SectionCard>
            )}
          </>
        }
        aside={
          /* Renders itself away for a viewer without `audit:read`. The
             commercial registration and tax card that used to sit above it now
             live on the Documents tab. */
          <EntityActivity entityType="ThirdParty" entityId={record.id} />
        }
      />
      )}
    </Page>
  );
}
