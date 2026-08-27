import type { ErrorText } from "./errors";
import type { ImportPlan } from "./plan";

// ---------------------------------------------------------------------------
// The review screen's view of a plan.
//
// The plan itself is not what crosses to the browser. A 2,000-row plan carries
// a full ProductInput per row — forty fields each — and the review screen shows
// twenty of them and a count. Sending the rest would be a megabyte of payload
// per keystroke on the manufacturer merge, to render nothing.
//
// It is also the safer shape. The commit NEVER takes a plan from the client: it
// re-derives one from the file and the mapping, exactly as this did (D48). So
// what crosses is a picture, and a picture cannot be edited into a product.
// ---------------------------------------------------------------------------

/** How many ready rows the review previews (§11.4). */
export const PREVIEW_ROWS = 20;

/**
 * How many failures the review lists before deferring to the download.
 *
 * A file can fail in every row — a mapping that put prices in the name column
 * does exactly that — and a page that renders two thousand error lines is one
 * nobody scrolls. The file is the way to read them all; the screen's job is to
 * show enough to recognise the pattern.
 */
export const MAX_LISTED_ERRORS = 50;

export type PreviewRow = {
  n: number;
  ref: string;
  label: string;
  manufacturer: string;
  sellPrice: string;
  quantity: string;
};

export type ErrorLine = { n: number; message: string };

export type PlanSummary = {
  counts: { ready: number; failed: number; empty: number };
  newManufacturers: string[];
  newCategories: string[];
  totalQuantity: string;
  needsWarehouse: boolean;
  preview: PreviewRow[];
  errors: ErrorLine[];
  /** Failures beyond `errors` — the count the "and N more" line names. */
  moreErrors: number;
};

export function summarize(plan: ImportPlan, text: ErrorText): PlanSummary {
  const preview: PreviewRow[] = [];
  const errors: ErrorLine[] = [];
  let moreErrors = 0;

  for (const row of plan.rows) {
    if (row.status === "ready" && preview.length < PREVIEW_ROWS) {
      preview.push({
        n: row.n,
        // A blank ref is not missing data — it is the sequence being asked for
        // one (D54) — so it is shown as such rather than as an empty cell.
        ref: row.input.ref ?? "",
        label: row.input.label ?? "",
        manufacturer: row.manufacturerName ?? "",
        sellPrice: row.input.sellPrice ?? "",
        quantity: row.quantity ?? "",
      });
      continue;
    }
    if (row.status !== "failed") continue;

    if (errors.length < MAX_LISTED_ERRORS) {
      errors.push({
        n: row.n,
        message: [...new Set(row.errors.map(text))].join(" · "),
      });
    } else {
      moreErrors += 1;
    }
  }

  return {
    counts: plan.counts,
    newManufacturers: plan.newManufacturers,
    newCategories: plan.newCategories,
    totalQuantity: plan.totalQuantity,
    needsWarehouse: plan.needsWarehouse,
    preview,
    errors,
    moreErrors,
  };
}
