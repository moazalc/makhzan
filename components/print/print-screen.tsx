"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ArrowLeft, Download, Loader2, Printer, TriangleAlert } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { savePrintOptions } from "@/lib/print/actions";
import {
  isPrintParam,
  optionsToQuery,
  type DocLang,
  type Paper,
  type PrintDocType,
  type PrintOptions,
  type PrintToggle,
} from "@/lib/print/config";

type Labels = {
  back: string;
  print: string;
  download: string;
  preview: string;
  paper: string;
  language: string;
  currency: string;
  columns: string;
  all: string;
  always: string;
  pricesHidden: string;
  show: string;
  copy: string;
  remembered: string;
  loading: string;
  slow: string;
  overflow: string;
  busy: string;
  failed: string;
  popupBlocked: string;
};

type Preview =
  | { state: "loading"; slow: boolean }
  | { state: "ready"; url: string; fileName: string; overflow: boolean }
  | { state: "error"; message: string };

const LANGS: { value: DocLang; label: string }[] = [
  { value: "ar", label: "عربي" },
  { value: "en", label: "English" },
];

/**
 * The print screen (#2): options on one side, the real server-made PDF as the
 * preview on the other. Print and Download use that same PDF, so what is
 * previewed is exactly what comes out — the browser never lays the page out.
 */
export function PrintScreen({
  type,
  initial,
  backHref,
  heading,
  papers,
  currencies,
  toggles,
  columns,
  labels,
}: {
  type: PrintDocType;
  initial: PrintOptions;
  backHref: string;
  heading: string;
  papers: { value: Paper; label: string }[];
  currencies: string[];
  toggles: { key: PrintToggle; label: string }[];
  columns: { key: string; label: string; locked: boolean; money: boolean }[];
  labels: Labels;
}) {
  const [opts, setOpts] = useState<PrintOptions>(initial);
  const [preview, setPreview] = useState<Preview>({ state: "loading", slow: false });
  const [notice, setNotice] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // The document's own query (statement filters, report parameters) rides
  // along untouched; only the engine's keys are replaced.
  const pdfUrl = useMemo(() => {
    const query = new URLSearchParams();
    searchParams.forEach((value, key) => {
      if (!isPrintParam(key)) query.append(key, value);
    });
    optionsToQuery(opts).forEach((value, key) => query.set(key, value));
    return `/api/print?u=${encodeURIComponent(`${pathname}?${query.toString()}`)}`;
  }, [opts, pathname, searchParams]);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    // Debounced so ticking three boxes in a row makes one PDF, not three.
    const debounce = setTimeout(async () => {
      setPreview({ state: "loading", slow: false });
      const slow = setTimeout(() => setPreview({ state: "loading", slow: true }), 2000);
      try {
        const response = await fetch(pdfUrl, { signal: controller.signal });
        if (!response.ok) {
          setPreview({ state: "error", message: response.status === 503 ? labels.busy : labels.failed });
          return;
        }
        const blob = await response.blob();
        objectUrl = URL.createObjectURL(blob);
        setPreview({
          state: "ready",
          url: objectUrl,
          fileName: decodeURIComponent(response.headers.get("X-Print-Filename") ?? "document.pdf"),
          overflow: response.headers.get("X-Print-Overflow") === "1",
        });
      } catch (error) {
        if ((error as Error).name !== "AbortError") setPreview({ state: "error", message: labels.failed });
      } finally {
        clearTimeout(slow);
      }
    }, 350);
    return () => {
      clearTimeout(debounce);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pdfUrl, labels.busy, labels.failed]);

  const remember = useCallback(() => {
    void savePrintOptions(type, opts);
  }, [type, opts]);

  const onPrint = () => {
    if (preview.state !== "ready") return;
    remember();
    setNotice(null);
    try {
      frame.current?.contentWindow?.focus();
      frame.current?.contentWindow?.print();
    } catch {
      window.open(preview.url, "_blank", "noopener");
      setNotice(labels.popupBlocked);
    }
  };

  const onDownload = () => {
    if (preview.state !== "ready") return;
    remember();
    const a = document.createElement("a");
    a.href = preview.url;
    a.download = preview.fileName;
    a.click();
  };

  const set = <K extends keyof PrintOptions>(key: K, value: PrintOptions[K]) =>
    setOpts((current) => ({ ...current, [key]: value }));

  const toggleColumn = (key: string, on: boolean) =>
    setOpts((current) => ({
      ...current,
      hidden: on ? current.hidden.filter((k) => k !== key) : [...new Set([...current.hidden, key])],
    }));

  const ready = preview.state === "ready";
  const pricesOff = toggles.some((t) => t.key === "prices") && !opts.prices;

  return (
    <div className="fixed inset-0 z-10 flex flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-2.5 sm:px-6">
        <Link href={backHref} className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}>
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {labels.back}
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold sm:text-base">{heading}</h1>
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={onDownload} disabled={!ready}>
          <Download className="size-4" />
          {labels.download}
        </Button>
        <Button size="sm" onClick={onPrint} disabled={!ready}>
          <Printer className="size-4" />
          {labels.print}
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex shrink-0 flex-col gap-6 overflow-y-auto border-b bg-card px-5 py-5 md:w-72 md:border-e md:border-b-0">
          {papers.length > 1 && (
            <Segmented
              label={labels.paper}
              value={opts.paper}
              options={papers}
              onChange={(v) => set("paper", v)}
            />
          )}
          <Segmented label={labels.language} value={opts.lang} options={LANGS} onChange={(v) => set("lang", v)} />
          {currencies.length > 1 && (
            <Segmented
              label={labels.currency}
              value={opts.currency ?? currencies[0]}
              options={currencies.map((c) => ({ value: c, label: c }))}
              onChange={(v) => set("currency", v)}
            />
          )}

          {columns.length > 0 && (
            <section className="flex flex-col gap-1">
              <div className="mb-1 flex items-baseline justify-between">
                <h2 className="text-xs font-semibold text-muted-foreground">{labels.columns}</h2>
                <button
                  type="button"
                  className="text-xs text-primary hover:underline"
                  onClick={() => set("hidden", [])}
                >
                  {labels.all}
                </button>
              </div>
              {columns.map((c) => {
                const byPrices = c.money && pricesOff;
                const on = !byPrices && (c.locked || !opts.hidden.includes(c.key));
                return (
                  <Label
                    key={c.key}
                    className={cn("flex min-h-8 items-center gap-2.5 font-normal", byPrices && "opacity-50")}
                  >
                    <Checkbox
                      checked={on}
                      disabled={c.locked || byPrices}
                      onCheckedChange={(checked) => toggleColumn(c.key, checked)}
                    />
                    <span>{c.label}</span>
                    {(c.locked || byPrices) && (
                      <span className="text-xs text-muted-foreground">
                        {c.locked ? labels.always : labels.pricesHidden}
                      </span>
                    )}
                  </Label>
                );
              })}
            </section>
          )}

          <section className="flex flex-col gap-1">
            <h2 className="mb-1 text-xs font-semibold text-muted-foreground">{labels.show}</h2>
            {toggles.map((t) => (
              <Label key={t.key} className="flex min-h-8 items-center gap-2.5 font-normal">
                <Checkbox checked={opts[t.key]} onCheckedChange={(checked) => set(t.key, checked)} />
                {t.label}
              </Label>
            ))}
            <Label className="flex min-h-8 items-center gap-2.5 font-normal">
              <Checkbox checked={opts.copy} onCheckedChange={(checked) => set("copy", checked)} />
              {labels.copy}
            </Label>
          </section>

          <p className="border-t pt-4 text-xs leading-relaxed text-muted-foreground">{labels.remembered}</p>
        </aside>

        <main className="flex min-h-[60vh] min-w-0 flex-1 flex-col bg-muted/40">
          {(notice || (ready && preview.overflow && opts.paper === "A5")) && (
            <div className="flex items-start gap-2 border-b bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>{notice ?? labels.overflow}</span>
            </div>
          )}
          {preview.state === "ready" ? (
            <iframe
              ref={frame}
              key={preview.url}
              src={`${preview.url}#view=FitH`}
              title={labels.preview}
              className="min-h-0 w-full flex-1 border-0"
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
              {preview.state === "loading" ? (
                <>
                  <Loader2 className="size-6 animate-spin" />
                  <span>{preview.slow ? labels.slow : labels.loading}</span>
                </>
              ) : (
                <>
                  <TriangleAlert className="size-6 text-destructive" />
                  <span>{preview.message}</span>
                </>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold text-muted-foreground">{label}</h2>
      <div role="group" aria-label={label} className="flex overflow-hidden rounded-md border">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-9 flex-1 border-e text-sm last:border-e-0",
              value === o.value ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}
