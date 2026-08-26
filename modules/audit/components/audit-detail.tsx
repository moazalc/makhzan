"use client";

import { FileSearch } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { UserAvatar } from "@/components/ui/user-avatar";
import { cn } from "@/lib/utils";

// The before/after view for one audit row, opened from the list and from an
// entity's Activity card.
//
// Everything here is rendered DEFENSIVELY: `before`/`after`/`meta` are `Json`
// columns written months or years ago by a version of the app that no longer
// exists, so nothing may assume a shape, a key set, or even an object. The rule
// is "show whatever is there, never throw" — an audit row that crashes the page
// it documents is worse than an ugly one.

type Props = {
  action: string;
  actionLabel: string;
  at: string;
  entityLabel: string | null;
  user: string | null;
  /** The actor's live identity, for the face. Null once the account is gone. */
  userId: string | null;
  userImagePath: string | null;
  requestId: string | null;
  ip: string | null;
  error: string | null;
  before: unknown;
  after: unknown;
  meta: unknown;
};

export function AuditDetail(props: Props) {
  const t = useDict().audit;
  const fields = changedFields(props.before, props.after);
  const meta = asRecord(props.meta);

  return (
    <Dialog>
      <DialogTrigger
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))}
        aria-label={t.detail.title}
      >
        <FileSearch className="size-4" />
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{props.actionLabel}</DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            {props.user && (
              <UserAvatar
                id={props.userId}
                name={props.user}
                imagePath={props.userImagePath}
              />
            )}
            <span>
              {[props.entityLabel, props.user, props.at].filter(Boolean).join(" · ")}
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] space-y-4 overflow-y-auto">
          {props.error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive">
              {props.error}
            </p>
          )}

          {fields.length > 0 ? (
            <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
              <table className="data-grid w-full text-base">
                <thead className="bg-muted text-foreground">
                  <tr>
                    <th className="px-4 py-3 text-start text-base font-semibold">{t.detail.field}</th>
                    <th className="px-4 py-3 text-start text-base font-semibold">{t.detail.before}</th>
                    <th className="px-4 py-3 text-start text-base font-semibold">{t.detail.after}</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map((field) => (
                    <tr key={field.key} className="border-t border-border">
                      <td className="px-4 py-3.5 font-mono text-sm">{field.key}</td>
                      <td className="px-4 py-3.5 text-muted-foreground">
                        {render(field.before, t.detail.empty)}
                      </td>
                      <td className="px-4 py-3.5">{render(field.after, t.detail.empty)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.detail.noChanges}</p>
          )}

          {meta && Object.keys(meta).length > 0 && (
            <dl className="grid gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs sm:grid-cols-2">
              {Object.entries(meta).map(([key, value]) => (
                <div key={key} className="flex gap-2">
                  <dt className="font-mono text-muted-foreground">{key}</dt>
                  <dd className="break-all">{render(value, t.detail.empty)}</dd>
                </div>
              ))}
            </dl>
          )}

          <dl className="grid gap-1 text-xs text-muted-foreground">
            {props.ip && (
              <div className="flex gap-2">
                <dt>{t.detail.ip}</dt>
                <dd className="font-mono">{props.ip}</dd>
              </div>
            )}
            {props.requestId && (
              <div className="flex gap-2">
                <dt>{t.detail.requestId}</dt>
                <dd className="font-mono break-all">{props.requestId}</dd>
              </div>
            )}
          </dl>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Union of the keys present on either side, in a stable order. */
function changedFields(before: unknown, after: unknown) {
  const b = asRecord(before);
  const a = asRecord(after);
  const keys = [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])].sort();
  return keys.map((key) => ({ key, before: b?.[key], after: a?.[key] }));
}

/** One JSON value as text. Objects and arrays fall back to compact JSON. */
function render(value: unknown, emptyLabel: string): string {
  if (value === null || value === undefined || value === "") return emptyLabel;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
