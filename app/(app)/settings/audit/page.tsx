import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  dateBounds,
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { guardPage } from "@/lib/rbac/guard";
import { getAuditLogs, getAuditFilterOptions } from "@/modules/audit/queries";
import { AUDIT_SORTABLE } from "@/modules/audit/service";
import { auditColumns } from "@/modules/audit/columns";
import { auditFilters } from "@/modules/audit/filters";
import type { AuditResult } from "@/lib/generated/prisma/enums";

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("audit:read");
  const raw = await searchParams;

  const params = parseListParams(raw, {
    sortable: AUDIT_SORTABLE,
    defaultSort: { field: "at", dir: "desc" },
  });

  // The filter options come from the data (see modules/audit/filters.ts), so
  // they must be fetched before the URL can be parsed against them.
  const options = await getAuditFilterOptions();
  const defs = auditFilters(options);
  const filters = parseFilters(raw, defs);
  const at = dateBounds(filters.at);

  const { rows, total } = await getAuditLogs({
    ...params,
    action: selectedValues(filters.action),
    userId: selectedValues(filters.user)?.[0],
    result: selectedValues<AuditResult>(filters.result),
    entityType: selectedValues(filters.entity),
    from: at.from,
    to: at.to,
  });

  const locale = await getLocale();
  const t = (await getDictionary(locale)).audit;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={auditColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        filters={defs}
        export={{ resource: "audit" }}
        getRowId={(row) => row.id}
      />
    </div>
  );
}
