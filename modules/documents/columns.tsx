import Link from "next/link";
import { FileText } from "lucide-react";
import type { Column, CellContext } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import { formatBytes } from "@/lib/storage/config";
import { attachableOf } from "@/lib/attachments/entities";
import { modules } from "@/lib/navigation";
import type { Locale } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { DocumentRow } from "./service";

const dict: Record<Locale, typeof en.documents> = {
  en: en.documents,
  ar: ar.documents,
};

/** Module labels from the nav registry, as in the filters — one set of names. */
const MODULE_LABELS = new Map(modules.map((m) => [m.id, m.label]));

// A photo and a document are told apart by tone as well as by word, because the
// icon column already differentiates them and a second identical-looking chip
// would be noise. Neutral for both: neither is a state, and the warning/success
// tones mean something in this app.
const KIND_TONE: Record<string, StatusTone> = {
  IMAGE: "info",
  DOCUMENT: "neutral",
};

function formatUploadedAt(at: Date, ctx: CellContext) {
  return <DateText value={at} ctx={ctx} timeStyle="short" />;
}

export const documentColumns: Column<DocumentRow>[] = [
  {
    id: "originalName",
    header: { en: en.documents.columns.file, ar: ar.documents.columns.file },
    sortable: true,
    cell: (row, { locale }) => (
      <a
        href={`/api/files/${row.id}`}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-3 group"
        title={dict[locale].open}
      >
        {row.kind === "IMAGE" ? (
          // A plain <img> behind the auth-checked route, for the same reason
          // the Attachments card uses one: next/image would fetch the URL with
          // no session. `?v=thumb` falls back to the full file server-side when
          // no thumbnail was made, so it is always safe to ask for.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/files/${row.id}?v=thumb`}
            alt=""
            loading="lazy"
            className="size-10 shrink-0 rounded bg-muted object-cover ring-1 ring-foreground/10"
          />
        ) : (
          <span className="flex size-10 shrink-0 items-center justify-center rounded bg-muted ring-1 ring-foreground/10">
            <FileText className="size-4 text-muted-foreground" />
          </span>
        )}
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium group-hover:underline">
            {row.originalName}
          </span>
          {row.caption && (
            <span className="truncate text-xs text-muted-foreground">
              {row.caption}
            </span>
          )}
        </span>
      </a>
    ),
  },
  {
    id: "kind",
    header: { en: en.documents.columns.kind, ar: ar.documents.columns.kind },
    cell: (row, { locale }) => (
      <StatusBadge
        tone={KIND_TONE[row.kind] ?? "neutral"}
        label={dict[locale].kind[row.kind]}
      />
    ),
  },
  {
    // The column this whole page exists for. Two lines: what kind of record it
    // is, and which one — "Expense / E0042". The type has to be shown, because
    // a bare reference means nothing on a list that mixes sixteen of them.
    id: "entity",
    header: { en: en.documents.columns.entity, ar: ar.documents.columns.entity },
    cell: (row, { locale }) => {
      const type = attachableOf(row.entityType).typeLabel[locale];
      // No parent left: the record was deleted and its files outlived it. Said
      // plainly rather than shown as a dead link — and worth seeing, because
      // this is the only screen where such a file surfaces at all.
      if (!row.entity) {
        return (
          <span className="flex flex-col">
            <span className="text-xs text-muted-foreground">{type}</span>
            <span className="text-sm text-muted-foreground italic">
              {dict[locale].orphan}
            </span>
          </span>
        );
      }
      return (
        <span className="flex flex-col">
          <span className="text-xs text-muted-foreground">{type}</span>
          {row.entity.href ? (
            <Link href={row.entity.href} className="text-sm hover:underline">
              {row.entity.label}
            </Link>
          ) : (
            <span className="text-sm">{row.entity.label}</span>
          )}
        </span>
      );
    },
  },
  {
    id: "module",
    header: { en: en.documents.columns.module, ar: ar.documents.columns.module },
    cell: (row, { locale }) => {
      const id = attachableOf(row.entityType).module;
      return (
        <span className="text-sm text-muted-foreground">
          {MODULE_LABELS.get(id)?.[locale] ?? id}
        </span>
      );
    },
  },
  {
    id: "size",
    header: { en: en.documents.columns.size, ar: ar.documents.columns.size },
    sortable: true,
    align: "end",
    cell: (row) => (
      <span className="whitespace-nowrap text-xs text-muted-foreground">
        {formatBytes(row.size)}
      </span>
    ),
  },
  {
    id: "uploadedByName",
    header: {
      en: en.documents.columns.uploadedBy,
      ar: ar.documents.columns.uploadedBy,
    },
    sortable: true,
    cell: (row) =>
      row.uploadedByName ? (
        // Live face, frozen name — the treatment `AttachmentRow` documents and
        // the audit trail uses. A deleted uploader keeps the name and falls
        // back to initials.
        <span className="flex items-center gap-2">
          <UserAvatar
            id={row.uploadedById}
            name={row.uploadedByName}
            imagePath={row.uploadedByImagePath}
          />
          <span className="text-sm">{row.uploadedByName}</span>
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "createdAt",
    header: { en: en.documents.columns.at, ar: ar.documents.columns.at },
    sortable: true,
    align: "end",
    cell: (row, { locale, calendar }) => (
      <span className="whitespace-nowrap text-xs text-muted-foreground">
        {formatUploadedAt(row.createdAt, { locale, calendar })}
      </span>
    ),
  },
];
