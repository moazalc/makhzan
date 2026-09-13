import { Check, Download, Minus } from "lucide-react";
import type { CellContext } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { Banner, type BannerTone } from "@/components/ui/banner";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateText } from "@/components/ui/date-text";
import { formatDateCell } from "@/lib/format";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import { formatBytes } from "@/lib/storage/config";
import type { BackupEntry, BackupHealth, LastRun } from "../catalog";
import type { BackupsOverview } from "../service";

type T = Dictionary["backups"];

const HEALTH_TONE: Record<BackupHealth, BannerTone> = {
  ok: "success",
  stale: "caution",
  failed: "danger",
  empty: "caution",
  unmounted: "info",
};

export function HealthBanner({
  overview,
  t,
  ctx,
}: {
  overview: BackupsOverview;
  t: T;
  ctx: CellContext;
}) {
  const newest = overview.entries[0];
  const when = newest
    ? formatDateCell(newest.takenAt, { ...ctx, dateStyle: "medium", timeStyle: "short" }).text
    : "";
  const copy = t.health[overview.health];
  const body = copy.body
    .replace("{when}", when)
    .replace("{error}", overview.lastRun?.error ?? "—");

  return (
    <Banner tone={HEALTH_TONE[overview.health]} title={copy.title}>
      {body}
    </Banner>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function LastRunCard({ lastRun, t, ctx }: { lastRun: LastRun; t: T; ctx: CellContext }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.lastRun.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <Item label={t.lastRun.result}>
            <Badge variant={lastRun.status === "ok" ? "success" : "destructive"}>
              {t.lastRun.status[lastRun.status]}
            </Badge>
          </Item>
          <Item label={t.lastRun.finishedAt}>
            <DateText value={lastRun.finishedAt} ctx={ctx} timeStyle="short" />
          </Item>
          <Item label={t.lastRun.trigger}>
            {t.lastRun.triggers[lastRun.trigger]}
            {lastRun.requestedBy && (
              <span className="text-muted-foreground"> · {lastRun.requestedBy}</span>
            )}
          </Item>
        </dl>
      </CardContent>
    </Card>
  );
}

const cell = "py-2 pe-4 align-middle";

export function BackupsTable({
  entries,
  canDownload,
  t,
  ctx,
}: {
  entries: BackupEntry[];
  canDownload: boolean;
  t: T;
  ctx: CellContext;
}) {
  if (entries.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.table.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className={`${cell} text-start font-medium`}>{t.table.takenAt}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.keptAs}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.database}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.files}</th>
                <th className={`${cell} text-start font-medium`}>{t.table.checksum}</th>
                {canDownload && (
                  <th className={`${cell} text-start font-medium`}>{t.table.download}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.stamp} className="border-b last:border-0">
                  <td className={`${cell} whitespace-nowrap`}>
                    <DateText value={entry.takenAt} ctx={ctx} timeStyle="short" />
                  </td>
                  <td className={cell}>
                    <div className="flex flex-wrap gap-1">
                      {entry.tiers.map((tier) => (
                        <Badge key={tier} variant={tier === "manual" ? "info" : "secondary"}>
                          {t.tiers[tier]}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {formatBytes(entry.dbBytes)}
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {entry.filesBytes === null ? "—" : formatBytes(entry.filesBytes)}
                  </td>
                  <td className={cell}>
                    {entry.hasChecksum ? (
                      <Check className="size-4 text-success" aria-label={t.table.checksum} />
                    ) : (
                      <Minus className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </td>
                  {canDownload && (
                    <td className={cell}>
                      <div className="flex gap-2">
                        <a
                          href={`/api/backups/${entry.stamp}?part=db`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          <Download />
                          {t.table.database}
                        </a>
                        {entry.filesBytes !== null && (
                          <a
                            href={`/api/backups/${entry.stamp}?part=files`}
                            className={buttonVariants({ variant: "outline", size: "sm" })}
                          >
                            <Download />
                            {t.table.files}
                          </a>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
