import Link from "next/link";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatDate } from "@/lib/format";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { Locale } from "@/lib/i18n/config";
import { auditActionLabel } from "@/lib/audit-actions";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { AuditRow } from "./service";
import { AuditDetail } from "./components/audit-detail";

const dict: Record<Locale, typeof en.audit> = { en: en.audit, ar: ar.audit };

// Where an entity type lives in the app, so the ref in the trail is a link back
// to the thing it describes. Types absent from this map (or rows whose entity
// has since been deleted, which is exactly when the trail matters most) render
// as plain text — never as a link to a 404.
const ENTITY_HREF: Record<string, (id: string) => string> = {
  ThirdParty: (id) => `/third-parties/${id}`,
  Product: (id) => `/products/${id}`,
  Warehouse: (id) => `/products/warehouses/${id}`,
  BankAccount: (id) => `/banking/${id}`,
  Invoice: (id) => `/invoices/${id}`,
  Order: (id) => `/invoices/orders/${id}`,
  User: (id) => `/settings/users/${id}`,
  Role: (id) => `/settings/roles/${id}`,
  Organization: () => "/settings/company",
};

const RESULT_TONE: Record<string, StatusTone> = {
  OK: "success",
  FORBIDDEN: "warning",
  ERROR: "danger",
};

export function formatAt(at: Date, ctx: CellContext) {
  return <DateText value={at} ctx={ctx} timeStyle="short" />;
}

/** The dialog trigger, shared by the list column and the entity Activity card. */
export function auditDetailFor(row: AuditRow, ctx: CellContext) {
  const { locale } = ctx;
  return (
    <AuditDetail
      action={row.action}
      actionLabel={auditActionLabel(row.action, locale)}
      // A string, not a <DateText>: the dialog's `at` is a prop, and a title
      // attribute has nothing to hang off inside one.
      at={formatDate(row.at, { ...ctx, timeStyle: "short" })}
      entityLabel={row.entityRef ?? row.entityType}
      user={row.userName ?? row.userEmail}
      userId={row.userId}
      userImagePath={row.userImagePath}
      requestId={row.requestId}
      ip={row.ip}
      error={row.error}
      before={row.before}
      after={row.after}
      meta={row.meta}
      key={row.id}
    />
  );
}

export const auditColumns: Column<AuditRow>[] = [
  {
    id: "at",
    header: { en: en.audit.columns.at, ar: ar.audit.columns.at },
    sortable: true,
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-xs text-muted-foreground">
        {formatAt(row.at, { locale, calendar })}
      </span>
    ),
    exportValue: (row) => row.at,
    exportFormat: "datetime",
  },
  {
    id: "userEmail",
    header: { en: en.audit.columns.user, ar: ar.audit.columns.user },
    sortable: true,
    cell: (row, { locale }) =>
      row.userName || row.userEmail ? (
        // The face is a LIVE join, the name a frozen snapshot — see
        // `AuditRow.userImagePath`. A deleted actor has `userId = null`, so
        // this falls back to initials derived from the snapshot name.
        <span className="flex items-center gap-2">
          <UserAvatar
            id={row.userId}
            name={row.userName ?? row.userEmail}
            imagePath={row.userImagePath}
          />
          <span className="flex flex-col">
            <span className="font-medium">{row.userName ?? row.userEmail}</span>
            {row.userName && row.userEmail && (
              <span className="text-xs text-muted-foreground">{row.userEmail}</span>
            )}
          </span>
        </span>
      ) : (
        // No actor at all: a failed sign-in against an address that isn't a
        // user, or a row whose user was deleted without a snapshot. No chip —
        // an initials bubble reading "?" beside "Anonymous" is noise.
        <span className="text-muted-foreground">{dict[locale].anonymous}</span>
      ),
    exportValue: (row, { locale }) =>
      row.userName ?? row.userEmail ?? dict[locale].anonymous,
  },
  {
    id: "action",
    header: { en: en.audit.columns.action, ar: ar.audit.columns.action },
    sortable: true,
    cell: (row, { locale }) => auditActionLabel(row.action, locale),
    exportValue: (row, { locale }) => auditActionLabel(row.action, locale),
  },
  {
    id: "entity",
    header: { en: en.audit.columns.entity, ar: ar.audit.columns.entity },
    cell: (row) => {
      const label = row.entityRef ?? row.entityType;
      if (!label) return "—";
      const href = row.entityType && row.entityId ? ENTITY_HREF[row.entityType]?.(row.entityId) : null;
      return href ? (
        <Link href={href} className="font-mono text-xs hover:underline">
          {label}
        </Link>
      ) : (
        <span className="font-mono text-xs">{label}</span>
      );
    },
    exportValue: (row) => row.entityRef ?? row.entityType,
  },
  {
    id: "result",
    header: { en: en.audit.columns.result, ar: ar.audit.columns.result },
    sortable: true,
    cell: (row, { locale }) => (
      <StatusBadge
        tone={RESULT_TONE[row.result] ?? "neutral"}
        label={dict[locale].result[row.result]}
      />
    ),
    exportValue: (row, { locale }) => dict[locale].result[row.result],
  },
  {
    id: "detail",
    header: { en: en.audit.columns.detail, ar: ar.audit.columns.detail },
    align: "end",
    // The detail column is a dialog trigger, so it has no export value; the
    // audit export carries the underlying facts instead (see the registry).
    cell: (row, ctx) => auditDetailFor(row, ctx),
  },
];

/** The Activity card's columns: the same data minus the actor's own entity. */
export const activityColumns: Column<AuditRow>[] = [
  auditColumns[0],
  auditColumns[1],
  auditColumns[2],
  auditColumns[4],
  auditColumns[5],
];
