import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { StaticTable } from "@/components/data-table/static-table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { getActivityFor } from "../queries";
import { activityColumns } from "../columns";

/**
 * The Activity card for an entity's detail page — the place the audit trail is
 * actually read ("who changed this customer's credit terms?"), rather than the
 * global list, which is for investigations.
 *
 * Renders nothing at all without `audit:read`, instead of letting the service's
 * `enforce()` throw and take the whole detail page down with it: the card is an
 * addition to someone else's page, so its absence must be invisible.
 *
 * A `StaticTable`, not a `DataTable` — this is a fixed in-page sub-table with
 * no search, sort or pager (see components/data-table/static-table.tsx).
 */
export async function EntityActivity({
  entityType,
  entityId,
  take = 20,
}: {
  entityType: string;
  entityId: string;
  take?: number;
}) {
  const user = await getCurrentUser();
  if (!can(user, "audit:read")) return null;

  const rows = await getActivityFor(entityType, entityId, take);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).audit;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.activity.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <StaticTable
          columns={activityColumns}
          rows={rows}
          getRowId={(row) => row.id}
          emptyLabel={t.activity.empty}
        />
      </CardContent>
    </Card>
  );
}
