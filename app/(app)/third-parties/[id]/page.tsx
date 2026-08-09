import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { countryName } from "@/lib/countries";
import { getThirdPartyById, getStatement } from "@/modules/third-parties/queries";
import {
  parseStatementUrl,
  statementQuery,
} from "@/modules/third-parties/statement-params";
import { PartyStatementView } from "@/modules/third-parties/components/party-statement";
import { StatementToolbar } from "@/modules/third-parties/components/statement-toolbar";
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
  const tab = raw.tab === "statement" && canReadCredit ? "statement" : "details";

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.thirdParties;
  const displayName = record.displayName ?? record.name;
  const archived = record.status === "ARCHIVED";

  // Parsed by the shared reader, which the export loader and the print route
  // also use — the three must agree on what a given URL means.
  const url = parseStatementUrl(raw);
  const statement =
    tab === "statement" ? await getStatement(statementQuery(record.id, url)) : null;

  return (
    // No summary strip: a third party carries no figures worth a KPI band, and
    // a strip of kind/currency would be decoration. Balances live in banking.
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
      {canReadCredit && (
        <PageTabs>
          <PageTab href={`/third-parties/${record.id}`} active={tab === "details"}>
            {t.tabs.details}
          </PageTab>
          <PageTab
            href={`/third-parties/${record.id}?tab=statement`}
            active={tab === "statement"}
          >
            {t.tabs.statement}
          </PageTab>
        </PageTabs>
      )}

      {statement ? (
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
            locale={locale}
            dict={dict}
          />
        </div>
      ) : (
      <DetailColumns
        main={
          <>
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
          // Renders itself away for a viewer without `audit:read`.
          <EntityActivity entityType="ThirdParty" entityId={record.id} />
        }
      />
      )}
    </Page>
  );
}
