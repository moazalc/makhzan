import Link from "next/link";
import { FileText, Paperclip } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatBytes } from "@/lib/storage/config";
import { UserAvatar } from "@/components/ui/user-avatar";
import { SectionCard } from "@/components/layout/detail";
import type { AttachmentRow } from "../queries";

// ---------------------------------------------------------------------------
// Every file behind a ledger, grouped by the row it hangs off.
//
// The counterpart to <AttachmentsCard>, which shows ONE record's files. This
// shows many records' files at once — the paper trail for a whole bank account
// or a whole party — and the grouping IS the feature: a list of forty deposit
// slips with no indication of which payment each belongs to answers no question
// anybody has.
//
// READ-ONLY, deliberately. A file is uploaded and deleted where it lives, on
// the movement it documents; offering a delete button here would mean two
// screens can destroy the same row and only one of them knows what it was
// attached to. The link on each group is the way back to that place.
//
// Presentational, and takes items already decorated — which voucher, which
// date, which amount are banking's facts, and resolving them here would drag
// this file into a module it has no business importing from. The server code
// that builds `RollupGroup[]` lives beside the ledger it reads.
// ---------------------------------------------------------------------------

export type RollupGroup = {
  /**
   * The record these files hang off. Used as the anchor target, so a paperclip
   * elsewhere can deep-link straight to this group — see the paperclip in
   * `modules/third-parties/statement-columns.tsx`, which points at
   * `#entry-<id>`.
   */
  anchorId: string;
  /** The row's own handle — a voucher number, or its date when it has none. */
  title: string;
  /** Amount, type, description: whatever tells the reader which movement this is. */
  subtitle: string | null;
  /** Where to go to act on this row. Null when the row has no page of its own. */
  href: string | null;
  files: AttachmentRow[];
};

export async function AttachmentRollup({
  groups,
  title,
  emptyLabel,
}: {
  groups: RollupGroup[];
  title: string;
  /** Shown in place of the list. Required: a silent empty section reads as broken. */
  emptyLabel: string;
}) {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.attachments;

  return (
    <SectionCard title={title}>
      {groups.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="space-y-4">
          {groups.map((group) => (
            // `scroll-mt` so a deep link from a paperclip does not park the
            // group under the sticky page header.
            <li key={group.anchorId} id={group.anchorId} className="scroll-mt-24">
              <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <Paperclip className="size-3.5 shrink-0 self-center text-muted-foreground" />
                {group.href ? (
                  <Link
                    href={group.href}
                    className="font-mono text-sm underline-offset-4 hover:underline"
                  >
                    {group.title}
                  </Link>
                ) : (
                  <span className="font-mono text-sm">{group.title}</span>
                )}
                {group.subtitle && (
                  <span className="text-sm text-muted-foreground">{group.subtitle}</span>
                )}
              </div>

              <ul className="divide-y rounded-lg ring-1 ring-foreground/10">
                {group.files.map((file) => (
                  <li key={file.id} className="flex items-center gap-3 px-3 py-2">
                    {file.kind === "IMAGE" ? (
                      // The small square copy — this list can hold a hundred
                      // images. `?v=thumb` is always safe to ask for: the route
                      // falls back to the full file when no thumbnail exists,
                      // so `hasThumb` never has to be consulted. A plain <img>
                      // for the same reason the card uses one: these are
                      // private files behind an auth-checked route.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/files/${file.id}?v=thumb`}
                        alt={file.caption ?? file.originalName}
                        loading="lazy"
                        className="size-8 shrink-0 rounded bg-muted object-cover"
                      />
                    ) : (
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <a
                      href={`/api/files/${file.id}`}
                      className="min-w-0 flex-1 truncate text-sm hover:underline"
                    >
                      {file.caption ?? file.originalName}
                    </a>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatBytes(file.size)}
                    </span>
                    {file.uploadedByName && (
                      <span className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                        <UserAvatar
                          id={file.uploadedById}
                          name={file.uploadedByName}
                          imagePath={file.uploadedByImagePath}
                        />
                        {file.uploadedByName}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">{t.rollupNote}</p>
    </SectionCard>
  );
}
