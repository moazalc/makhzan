import Link from "next/link";
import { CheckCircle2, Download } from "lucide-react";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Screen 5 (§11.5). What landed, and the two things anyone does next.
//
// The problem-rows download is offered a second time here rather than only on
// the review screen, because this is the moment people actually click it: the
// good rows are in, the catalogue is real, and the eleven that failed are now
// the only work left instead of an obstacle in front of the import.
// ---------------------------------------------------------------------------

export type DoneCounts = {
  created: number;
  failed: number;
  skipped: number;
  brands: number;
  categories: number;
  stock: number;
};

export function DoneStep({
  counts,
  productsHref,
  againHref,
  errorsHref,
  dict,
}: {
  counts: DoneCounts;
  productsHref: string;
  againHref: string;
  errorsHref: string;
  dict: Dictionary;
}) {
  const t = dict.productsImport.done;

  const lines: string[] = [];
  if (counts.brands > 0) lines.push(t.brands.replace("{count}", String(counts.brands)));
  if (counts.categories > 0) {
    lines.push(t.categories.replace("{count}", String(counts.categories)));
  }
  if (counts.stock > 0) lines.push(t.stock.replace("{count}", String(counts.stock)));
  if (counts.skipped > 0) {
    lines.push(t.skipped.replace("{count}", String(counts.skipped)));
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-1 size-6 shrink-0 text-success" aria-hidden />
        <div className="space-y-1">
          <p className="text-xl font-semibold">
            {t.created.replace("{count}", String(counts.created))}
          </p>
          {lines.length > 0 && (
            <p className="text-sm text-muted-foreground">{lines.join(" · ")}</p>
          )}
        </div>
      </div>

      {counts.failed > 0 && (
        <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-4">
          <p className="text-sm font-medium">
            {t.failed.replace("{count}", String(counts.failed))}
          </p>
          <p className="text-sm text-muted-foreground">{t.downloadHint}</p>
          <a
            href={errorsHref}
            className="inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <Download className="size-4" aria-hidden />
            {t.download}
          </a>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Link href={productsHref} className={cn(buttonVariants())}>
          {t.toProducts}
        </Link>
        <Link
          href={againHref}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {t.again}
        </Link>
      </div>
    </div>
  );
}
