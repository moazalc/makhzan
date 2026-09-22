import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import { ViewChips, viewHref } from "@/components/data-table/view-chips";
import {
  getPartyFigures,
  getThirdParties,
  getThirdPartyViewCounts,
} from "@/modules/third-parties/queries";
import {
  THIRD_PARTY_SORTABLE,
  THIRD_PARTY_VIEWS,
  type ThirdPartyTypeFilter,
  type ThirdPartyView,
} from "@/modules/third-parties/service";
import { thirdPartyColumns, type ThirdPartyListRow } from "@/modules/third-parties/columns";
import { thirdPartyFilters } from "@/modules/third-parties/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// The address book (2026-09-22 redesign). Each party has its money beside it —
// what they owe us, what we owe them, what is late, when they last traded —
// and chips find the ones that owe, the ones we owe and the late payers. The
// role filter stays: the sidebar's Customers and Vendors links use it.
// ---------------------------------------------------------------------------

export default async function ThirdPartiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("third-parties:read");
  const raw = await searchParams;
  const filters = parseFilters(raw, thirdPartyFilters);
  const type = filters.type.values[0] as ThirdPartyTypeFilter;
  const status = filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: THIRD_PARTY_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canCreate = can(user, "third-parties:create");
  // Balances are credit-ledger data and lateness is invoice data, each behind
  // its own grant; without one, its column reads empty and its chip is not
  // offered — nor honoured from a hand-typed URL.
  const access = { balances: can(user, "banking:read"), invoices: can(user, "invoices:read") };
  const offered = THIRD_PARTY_VIEWS.filter((v) => (v === "late" ? access.invoices : access.balances));
  const rawView = typeof raw.view === "string" ? raw.view : null;
  const view = offered.includes(rawView as ThirdPartyView) ? (rawView as ThirdPartyView) : null;

  const [{ rows, total }, counts] = await Promise.all([
    getThirdParties({ ...params, type, status, view: view ?? undefined }),
    getThirdPartyViewCounts({ type, status }),
  ]);
  const figures = await getPartyFigures(rows.map((r) => r.id), access);
  const listRows: ThirdPartyListRow[] = rows.map((row) => ({ ...row, figures: figures.get(row.id) }));

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const heading =
    status === "archived"
      ? dict.thirdParties.archived
      : type === "customer"
        ? dict.thirdParties.customers
        : type === "vendor"
          ? dict.thirdParties.vendors
          : dict.thirdParties.all;
  const tl = dict.thirdParties.list;
  const chips = [
    { key: "all", label: tl.views.all, href: viewHref("/third-parties", raw, null), active: view === null },
    ...offered.map((v) => ({
      key: v,
      label: tl.views[v],
      href: viewHref("/third-parties", raw, v),
      active: view === v,
      count: counts[v],
      alert: v === "late",
    })),
  ];

  return (
    <Page>
      <PageHeader
        title={heading}
        subtitle={dict.thirdParties.subtitle}
        actions={
          canCreate ? (
            <Link
              href="/third-parties/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {dict.thirdParties.new}
            </Link>
          ) : undefined
        }
      />

      {offered.length > 0 && <ViewChips chips={chips} />}
      <DataTable
        columns={thirdPartyColumns}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/third-parties/${row.id}`}
        filters={thirdPartyFilters}
        export={{ resource: "third-parties" }}
      />
    </Page>
  );
}
