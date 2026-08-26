import { FileText, Paperclip } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatBytes } from "@/lib/storage/config";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import {
  attachableOf,
  type AttachableType,
  type AttachmentKindKey,
} from "@/lib/attachments/entities";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UserAvatar } from "@/components/ui/user-avatar";
import { getAttachments } from "../queries";
import {
  deleteAttachmentAction,
  setPrimaryAttachmentAction,
  uploadAttachmentAction,
} from "../actions";
import { AttachmentUploader } from "./attachment-uploader";
import { DeleteAttachmentButton, SetPrimaryButton } from "./attachment-row-actions";

/**
 * The Attachments card — drop it on any detail page whose entity is declared in
 * lib/attachments/entities.ts and it works. That registry is the only thing
 * that needs to change to give a new entity files.
 *
 * Renders nothing at all without the parent's read permission, the same way
 * `EntityActivity` does: this is an addition to somebody else's page, so its
 * absence has to be invisible rather than taking the whole page down with a
 * thrown `ForbiddenError`.
 *
 * A Server Component. The two client islands inside it are the upload form
 * (which has to re-encode a file before posting) and the row buttons.
 */
export async function AttachmentsCard({
  entityType,
  entityId,
  revalidate,
  title,
  chrome = "card",
  kind,
}: {
  entityType: AttachableType;
  entityId: string;
  /** The route to refresh after a change — usually the page's own path. */
  revalidate: string;
  /** Overrides the registry's label, for a page that needs a narrower name. */
  title?: string;
  /**
   * `card` on a page that shows this among other panels; `bare` inside a tab,
   * where the tab already carries the title and a second one directly under it
   * would just be the same word twice. The other tab panels in the app are bare
   * too, so a lone Card here would read as a stray box.
   */
  chrome?: "card" | "bare";
  /**
   * Show only one kind of file. Products pass "DOCUMENT": their photos are a
   * field on the product form and are shown on the Identification panel, so a
   * card here that also listed them would be a second, editable copy of the
   * same gallery in a place that calls itself Documents.
   *
   * Whatever is passed here MUST match what `getAttachmentsTab` is given, or
   * the tab's count and the panel's contents disagree.
   */
  kind?: AttachmentKindKey;
}) {
  const entity = attachableOf(entityType);
  const user = await getCurrentUser();
  if (!can(user, entity.read)) return null;

  const canWrite = can(user, entity.write);
  const rows = await getAttachments(entityType, entityId, kind);
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.attachments;

  // Nothing to show and nothing the viewer could add — don't spend a card on an
  // empty state they can't act on.
  if (rows.length === 0 && !canWrite) return null;

  const images = rows.filter((row) => row.kind === "IMAGE");
  const documents = rows.filter((row) => row.kind === "DOCUMENT");

  const body = (
    <>
        {rows.length === 0 && (
          <p className="text-sm text-muted-foreground">{t.empty}</p>
        )}

        {images.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {images.map((row) => (
              <li
                key={row.id}
                className="group relative overflow-hidden rounded-lg ring-1 ring-foreground/10"
              >
                <a href={`/api/files/${row.id}`} target="_blank" rel="noreferrer">
                  {/* A plain <img>, not next/image: these are private files
                      behind an auth-checked route, and the optimizer would
                      need its own fetch of a URL it has no session for. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/files/${row.id}`}
                    alt={row.caption ?? row.originalName}
                    loading="lazy"
                    className="aspect-square w-full bg-muted object-cover"
                  />
                </a>
                {row.isPrimary && (
                  <span className="absolute top-1 start-1 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium">
                    {t.primary}
                  </span>
                )}
                <div className="flex items-center justify-between gap-1 px-2 py-1">
                  <span
                    className="truncate text-xs text-muted-foreground"
                    title={row.originalName}
                  >
                    {row.caption ?? row.originalName}
                  </span>
                  {canWrite && (
                    <span className="flex shrink-0">
                      {!row.isPrimary && (
                        <SetPrimaryButton
                          action={setPrimaryAttachmentAction}
                          id={row.id}
                          revalidate={revalidate}
                        />
                      )}
                      <DeleteAttachmentButton
                        action={deleteAttachmentAction}
                        id={row.id}
                        name={row.originalName}
                        revalidate={revalidate}
                      />
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {documents.length > 0 && (
          <ul className="divide-y rounded-lg ring-1 ring-foreground/10">
            {documents.map((row) => (
              <li key={row.id} className="flex items-center gap-3 px-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <a
                  href={`/api/files/${row.id}`}
                  className="min-w-0 flex-1 truncate text-sm hover:underline"
                >
                  {row.caption ?? row.originalName}
                </a>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {formatBytes(row.size)}
                </span>
                {row.uploadedByName && (
                  // A live face beside a frozen name — see
                  // `AttachmentRow.uploadedByImagePath`.
                  <span className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                    <UserAvatar
                      id={row.uploadedById}
                      name={row.uploadedByName}
                      imagePath={row.uploadedByImagePath}
                    />
                    {row.uploadedByName}
                  </span>
                )}
                {canWrite && (
                  <DeleteAttachmentButton
                    action={deleteAttachmentAction}
                    id={row.id}
                    name={row.originalName}
                    revalidate={revalidate}
                  />
                )}
              </li>
            ))}
          </ul>
        )}

        {canWrite && (
          <AttachmentUploader
            action={uploadAttachmentAction}
            entityType={entityType}
            entityId={entityId}
            revalidate={revalidate}
          />
        )}
    </>
  );

  if (chrome === "bare") return <div className="space-y-4">{body}</div>;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Paperclip className="size-4 text-muted-foreground" />
          {title ?? entity.label[locale]}
          {rows.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground">
              ({rows.length})
            </span>
          )}
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">{body}</CardContent>
    </Card>
  );
}
