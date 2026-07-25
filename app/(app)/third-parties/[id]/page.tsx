import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { countryName } from "@/lib/countries";
import { getThirdPartyById } from "@/modules/third-parties/queries";
import {
  archiveThirdPartyAction,
  restoreThirdPartyAction,
} from "@/modules/third-parties/actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { EntityActivity } from "@/modules/audit/components/entity-activity";
import { guardPage } from "@/lib/rbac/guard";

export default async function ThirdPartyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("third-parties:read");
  const { id } = await params;
  const record = await getThirdPartyById(id);
  if (!record) notFound();

  const user = await getCurrentUser();
  const canEdit = can(user, "third-parties:update");
  const canArchive = can(user, "third-parties:archive");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.thirdParties;
  const displayName = record.displayName ?? record.name;

  return (
    <div className="max-w-3xl space-y-6">
      <Link
        href="/third-parties"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{displayName}</h1>
            <Badge variant={record.status === "ACTIVE" ? "secondary" : "outline"}>
              {record.status === "ACTIVE" ? t.status.active : t.status.archived}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">{record.code}</p>
        </div>

        <div className="flex items-center gap-2">
          {canEdit && (
            <Link
              href={`/third-parties/${record.id}/edit`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil />
              {t.actions.edit}
            </Link>
          )}
          {canArchive && record.status === "ACTIVE" && (
            <form action={archiveThirdPartyAction.bind(null, record.id)}>
              <Button type="submit" variant="destructive" size="sm">
                {t.actions.archive}
              </Button>
            </form>
          )}
          {canArchive && record.status === "ARCHIVED" && (
            <form action={restoreThirdPartyAction.bind(null, record.id)}>
              <Button type="submit" variant="outline" size="sm">
                {t.actions.restore}
              </Button>
            </form>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.identity}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Row label={t.fields.kind}>
              {record.kind === "COMPANY" ? t.kind.company : t.kind.individual}
            </Row>
            <Row label={t.fields.roles}>
              <span className="flex gap-1">
                {record.isCustomer && <Badge>{t.role.customer}</Badge>}
                {record.isVendor && <Badge variant="outline">{t.role.vendor}</Badge>}
              </span>
            </Row>
            <Value label={t.fields.name} value={record.name} dict={dict} />
            <Value label={t.fields.currency} value={record.currency} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.contact}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.email} value={record.email} dict={dict} />
            <Value label={t.fields.phone} value={record.phone} dict={dict} />
            <Value label={t.fields.mobile} value={record.mobile} dict={dict} />
            <Value label={t.fields.website} value={record.website} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.address}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.addressLine1} value={record.addressLine1} dict={dict} />
            <Value label={t.fields.addressLine2} value={record.addressLine2} dict={dict} />
            <Value label={t.fields.city} value={record.city} dict={dict} />
            <Value label={t.fields.state} value={record.state} dict={dict} />
            <Value label={t.fields.postalCode} value={record.postalCode} dict={dict} />
            <Value label={t.fields.country} value={countryName(record.country, locale) || null} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      {(record.notePublic || record.notePrivate) && (
        <Card>
          <CardHeader>
            <CardTitle>{t.sections.notes}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Value label={t.fields.notePublic} value={record.notePublic} dict={dict} />
              <Value label={t.fields.notePrivate} value={record.notePrivate} dict={dict} />
            </dl>
          </CardContent>
        </Card>
      )}

      {/* Renders itself away for a viewer without `audit:read`. */}
      <EntityActivity entityType="ThirdParty" entityId={record.id} />
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function Value({
  label,
  value,
  dict,
}: {
  label: string;
  value: string | null;
  dict: Dictionary;
}) {
  return <Row label={label}>{value || dict.thirdParties.noValue}</Row>;
}
