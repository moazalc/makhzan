"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Star, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { acceptList, IMAGE_MIMES } from "@/lib/storage/config";

// ---------------------------------------------------------------------------
// The photo strip on the product form.
//
// A FIELD, not an uploader. Nothing here talks to the server: it holds what the
// user has picked and hands it to the form, which applies the whole batch after
// the product is saved (modules/products/photos.ts explains why it has to work
// that way for a product that does not exist yet). The consequence a user can
// see is the one they already expect from every other field on the page —
// pressing Cancel discards the photos too.
// ---------------------------------------------------------------------------

/** A photo already stored against this product. */
export type ExistingPhoto = {
  key: string;
  kind: "existing";
  /** Attachment id — how it is displayed, removed, and made primary. */
  id: string;
  name: string;
};

/** A photo picked in the browser and not yet uploaded anywhere. */
export type NewPhoto = {
  key: string;
  kind: "new";
  file: File;
  /** Object URL for the preview. Revoked when the photo is dropped. */
  preview: string;
};

export type PhotoDraft = ExistingPhoto | NewPhoto;

let sequence = 0;
/** Stable local key. Filenames collide — three photos off a phone are all
 *  "image.jpg" — and an index shifts when an earlier photo is removed. */
function nextKey(): string {
  sequence += 1;
  return `photo-${sequence}`;
}

export function toExistingPhotos(
  rows: readonly { id: string; originalName: string; isPrimary: boolean }[],
): { photos: PhotoDraft[]; primaryKey: string | null } {
  let primaryKey: string | null = null;
  const photos = rows.map((row) => {
    const key = nextKey();
    if (row.isPrimary) primaryKey = key;
    return { key, kind: "existing" as const, id: row.id, name: row.originalName };
  });
  return { photos, primaryKey };
}

export function ProductPhotosField({
  photos,
  onPhotosChange,
  primaryKey,
  onPrimaryChange,
  disabled,
}: {
  photos: PhotoDraft[];
  onPhotosChange: (next: PhotoDraft[]) => void;
  /** Which photo is the main one, or null to leave the stored choice alone. */
  primaryKey: string | null;
  onPrimaryChange: (key: string | null) => void;
  disabled?: boolean;
}) {
  const dict = useDict();
  const t = dict.products.photos;
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // Object URLs are a manual allocation. Freeing them only on unmount would
  // hold every photo a user picked and then removed for as long as the form is
  // open, so removal frees its own; this is the backstop for navigating away.
  const liveUrls = useRef(new Set<string>());
  useEffect(() => {
    const urls = liveUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  function add(files: FileList | null) {
    if (!files || files.length === 0) return;
    const added: PhotoDraft[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) continue;
      const preview = URL.createObjectURL(file);
      liveUrls.current.add(preview);
      added.push({ key: nextKey(), kind: "new", file, preview });
    }
    if (added.length === 0) return;

    const next = [...photos, ...added];
    onPhotosChange(next);
    // The first photo on a product with none is its main photo without anyone
    // choosing: that is what "the first one becomes the main picture" means,
    // and it is what the list falls back to anyway.
    if (!primaryKey && photos.length === 0) onPrimaryChange(added[0].key);
  }

  function removeAt(key: string) {
    const target = photos.find((photo) => photo.key === key);
    if (target?.kind === "new") {
      URL.revokeObjectURL(target.preview);
      liveUrls.current.delete(target.preview);
    }
    const next = photos.filter((photo) => photo.key !== key);
    onPhotosChange(next);
    // Removing the main photo promotes the first survivor rather than leaving
    // the product with photos and no main one.
    if (primaryKey === key) onPrimaryChange(next[0]?.key ?? null);
  }

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        type="file"
        accept={acceptList(IMAGE_MIMES)}
        multiple
        tabIndex={-1}
        aria-label={t.label}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          add(event.target.files);
          // Cleared so picking the same file twice in a row still fires change.
          event.target.value = "";
        }}
      />

      {photos.length > 0 && (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {photos.map((photo) => {
            const isPrimary = photo.key === primaryKey;
            return (
              <li
                key={photo.key}
                className={cn(
                  "group relative overflow-hidden rounded-lg ring-1",
                  isPrimary ? "ring-2 ring-primary" : "ring-foreground/10",
                )}
              >
                {/* A plain <img>: a stored photo is a private file behind an
                    auth-checked route the optimizer has no session for, and a
                    new one is a blob: URL it could not fetch at all. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    photo.kind === "new"
                      ? photo.preview
                      : `/api/files/${photo.id}?v=thumb`
                  }
                  alt={photo.kind === "new" ? photo.file.name : photo.name}
                  loading="lazy"
                  className="aspect-square w-full bg-muted object-cover"
                />

                {isPrimary && (
                  <span className="absolute top-1 start-1 rounded bg-background/90 px-1.5 py-0.5 text-xs font-medium">
                    {t.main}
                  </span>
                )}

                <div className="flex items-center justify-between gap-1 px-1 py-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled || isPrimary}
                    title={t.setMain}
                    aria-label={t.setMain}
                    aria-pressed={isPrimary}
                    onClick={() => onPrimaryChange(photo.key)}
                  >
                    <Star
                      className={cn("size-4", isPrimary && "fill-current")}
                    />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={disabled}
                    title={t.remove}
                    aria-label={t.remove}
                    onClick={() => removeAt(photo.key)}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!disabled) add(event.dataTransfer.files);
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-5 text-center transition-colors",
          dragging ? "border-primary bg-accent/60" : "border-input",
          disabled && "opacity-50",
        )}
      >
        <ImagePlus className="size-5 text-muted-foreground" />
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="text-sm text-muted-foreground">{t.dropHint}</span>
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {t.add}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {photos.length === 0 ? t.empty : t.hint}
        </p>
      </div>
    </div>
  );
}
