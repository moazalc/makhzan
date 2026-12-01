import { AlertTriangle } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import type { ReportMeta } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// "3 documents have no dollar rate and are left out of the dollar figures."
//
// A document dated before any dollar rate existed cannot be measured in
// dollars. It is never measured as zero: it stays out of every dollar figure
// and is counted HERE, so a dollar total that covers less than the period says
// so. Rendered from `meta.unmeasured`, like the coverage note, so the screen and
// the print sheet cannot say different things.
// ---------------------------------------------------------------------------

export async function UnmeasuredNote({
  unmeasured,
  locale,
}: {
  unmeasured: ReportMeta["unmeasured"];
  locale: Locale;
}) {
  if (!unmeasured) return null;

  const dict = await getDictionary(locale);

  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <span>{dict.reports.unmeasured.replace("{n}", String(unmeasured))}</span>
    </p>
  );
}
