"use client";

import { useActionState, useRef, useState } from "react";
import { BookOpen, FileSpreadsheet, Table2, Upload, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { formatBytes, IMPORT_ACCEPT, maxBytesFor } from "@/lib/storage/config";
import { uploadImportAction, type UploadState } from "@/lib/import/actions";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Screen 1 (§11.1). A drop area, the template, and the row cap said out loud.
//
// The cap is on the screen rather than in the error the user would otherwise
// meet at row 2,001 (D47). That is the whole difference between a limit and a
// surprise, and it costs one line.
// ---------------------------------------------------------------------------

export function UploadStep({
  resource,
  maxRows,
}: {
  resource: string;
  maxRows: number;
}) {
  const dict = useDict();
  const t = dict.productsImport.upload;

  const [state, submit, pending] = useActionState<UploadState, FormData>(
    uploadImportAction,
    {},
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const maxBytes = maxBytesFor("import");

  function take(file: File | undefined) {
    if (!file || pending) return;
    setPicked(file);
    // The input is what FormData reads, so a DROPPED file has to be put into
    // it. DataTransfer is the only way to build a FileList by hand.
    const transfer = new DataTransfer();
    transfer.items.add(file);
    if (inputRef.current) inputRef.current.files = transfer.files;
  }

  function clear() {
    setPicked(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const failure = state.error
    ? dict.productsImport.failures[state.error]
        .replace("{rows}", String(maxRows))
        // TOO_MANY_ROWS is the one worth being specific about: "too many" is
        // advice nobody can act on, "2,431 rows" is.
        .concat(state.detail ? ` (${state.detail})` : "")
    : undefined;

  return (
    <form action={submit} className="max-w-2xl space-y-5">
      <input type="hidden" name="resource" value={resource} />

      <ErrorBanner>{failure}</ErrorBanner>

      <input
        ref={inputRef}
        type="file"
        name="file"
        accept={IMPORT_ACCEPT}
        disabled={pending}
        tabIndex={-1}
        aria-label={t.heading}
        className="sr-only"
        onChange={(event) => setPicked(event.target.files?.[0] ?? null)}
      />

      {picked ? (
        <div className="flex items-center gap-3 rounded-lg border border-input px-3 py-2.5">
          <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm" title={picked.name}>
            {picked.name}
          </span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {formatBytes(picked.size)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={clear}
            disabled={pending}
            aria-label={t.change}
          >
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        // The zone takes the drop; the button inside it is the single obvious
        // click target. Same shape as the attachment uploader, deliberately —
        // this is the second place in the app that takes a file and it should
        // not be the second way of taking one.
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!pending) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            take(event.dataTransfer.files?.[0]);
          }}
          className={cn(
            "flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-4 py-10 text-center transition-colors",
            dragging ? "border-primary bg-accent/60" : "border-input",
            state.error && "border-destructive",
            pending && "opacity-50",
          )}
        >
          <Upload className="size-6 text-muted-foreground" />
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-sm text-muted-foreground">{t.dropHint}</span>
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() => inputRef.current?.click()}
            >
              {t.browse}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t.limit
              .replace("{rows}", maxRows.toLocaleString())
              .concat(` · ${formatBytes(maxBytes)}`)}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        {/* The template is a peer of the drop area, not a footnote under it:
            for a shop starting from nothing it IS the path through this
            screen, and D41 exists because a template and a mapping step are
            not alternatives. The guide sits UNDER it and is a separate file:
            the template is a sheet you type into, and anything in it that is
            not your own data is something you have to work around. */}
        <div className="flex flex-col items-start gap-2">
          <a
            href={`/api/import/${resource}/template`}
            className="inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <Table2 className="size-4" aria-hidden />
            {t.template}
          </a>
          <a
            href={`/api/import/${resource}/instructions`}
            className="inline-flex items-center gap-2 text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            <BookOpen className="size-4" aria-hidden />
            {t.instructions}
          </a>
        </div>

        <Button type="submit" disabled={!picked || pending}>
          {pending ? t.working : t.submit}
        </Button>
      </div>

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>{t.templateHint}</p>
        <p>{t.instructionsHint}</p>
      </div>
    </form>
  );
}
