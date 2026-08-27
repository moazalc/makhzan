"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import {
  commitImportAction,
  planImportAction,
  type ImportErrorCode,
  type PlanRequest,
} from "@/lib/import/actions";
import type { PlanSummary } from "@/lib/import/summary";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Screen 4 (§11.4). The plan, rendered, and the last chance to change it.
//
// Two decisions live here and nowhere else:
//
//   THE MERGE (D49). Every manufacturer and category that would be created is
//   named, and each one can be pointed at a record that already exists. This is
//   the screen that catches a file carrying both `Bosch` and `بوش` — six years
//   of two people typing the same brand — before it becomes two brands forever.
//   Changing one re-derives the whole plan, so the counts above always describe
//   the decisions below.
//
//   THE WAREHOUSE (D57). The sheet says how many, never where. One picker for
//   the file, and the button stays disabled until it is answered.
// ---------------------------------------------------------------------------

export type NamedOption = { id: string; name: string };

export function ReviewStep({
  request,
  initial,
  manufacturers,
  categories,
  warehouses,
  errorsHref,
}: {
  /** Everything the plan was derived from — resent verbatim on every re-plan. */
  request: PlanRequest;
  initial: PlanSummary;
  manufacturers: NamedOption[];
  categories: NamedOption[];
  warehouses: NamedOption[];
  errorsHref: string;
}) {
  const dict = useDict();
  const t = dict.productsImport.review;
  const router = useRouter();

  const [summary, setSummary] = useState(initial);
  const [manufacturerMap, setManufacturerMap] = useState<Record<string, string>>({});
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  const [warehouseId, setWarehouseId] = useState("");
  const [failure, setFailure] = useState<ImportErrorCode | null>(null);
  const [replanning, startReplan] = useTransition();
  const [committing, setCommitting] = useState(false);

  function overrides(
    nextManufacturers: Record<string, string>,
    nextCategories: Record<string, string>,
  ) {
    return {
      manufacturers: prune(nextManufacturers),
      categories: prune(nextCategories),
    };
  }

  function repoint(
    kind: "manufacturers" | "categories",
    name: string,
    id: string,
  ) {
    const nextManufacturers =
      kind === "manufacturers"
        ? { ...manufacturerMap, [name]: id }
        : manufacturerMap;
    const nextCategories =
      kind === "categories" ? { ...categoryMap, [name]: id } : categoryMap;

    setManufacturerMap(nextManufacturers);
    setCategoryMap(nextCategories);

    // Re-derived server-side rather than patched here, so "will create 4" and
    // what the commit will actually create cannot come apart.
    startReplan(async () => {
      const result = await planImportAction({
        ...request,
        overrides: overrides(nextManufacturers, nextCategories),
      });
      if (result.ok) setSummary(result.summary);
      else setFailure(result.error);
    });
  }

  async function commit() {
    setCommitting(true);
    setFailure(null);
    const result = await commitImportAction({
      ...request,
      overrides: overrides(manufacturerMap, categoryMap),
      warehouseId: warehouseId || undefined,
    });
    // A success redirects and never returns; anything that comes back is a
    // refusal with a code on it.
    setCommitting(false);
    if (result?.error) setFailure(result.error);
  }

  const busy = replanning || committing;
  const stockBlocked = summary.needsWarehouse && !warehouseId;
  const canCommit = summary.counts.ready > 0 && !stockBlocked && !busy;

  return (
    <div className={cn("space-y-6", replanning && "opacity-70")}>
      <ErrorBanner>
        {failure ? dict.productsImport.failures[failure] : undefined}
      </ErrorBanner>

      {/* The headline counts. Ready first and largest, because it is the number
          the user came for; the other two are context for it. */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-xl font-semibold">
          {t.ready.replace("{count}", String(summary.counts.ready))}
        </p>
        {summary.counts.failed > 0 && (
          <p className="text-sm text-destructive">
            {t.failed.replace("{count}", String(summary.counts.failed))}
          </p>
        )}
        {summary.counts.empty > 0 && (
          <p className="text-sm text-muted-foreground">
            {t.empty.replace("{count}", String(summary.counts.empty))}
          </p>
        )}
      </div>

      <NewNames
        title={t.newManufacturers.replace(
          "{count}",
          String(summary.newManufacturers.length),
        )}
        hint={t.mergeHint}
        createLabel={t.createNew}
        // The names come from the FIRST plan, not the current one: a name
        // pointed at an existing record drops out of `newManufacturers`, and a
        // list that shrank as it was answered would take the undo with it.
        names={initial.newManufacturers}
        options={manufacturers}
        chosen={manufacturerMap}
        disabled={busy}
        onChoose={(name, id) => repoint("manufacturers", name, id)}
      />

      <NewNames
        title={t.newCategories.replace(
          "{count}",
          String(summary.newCategories.length),
        )}
        hint={t.mergeHint}
        createLabel={t.createNew}
        names={initial.newCategories}
        options={categories}
        chosen={categoryMap}
        disabled={busy}
        onChoose={(name, id) => repoint("categories", name, id)}
      />

      {summary.preview.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">
            {t.preview.replace("{count}", String(summary.preview.length))}
          </h2>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t.columns.row}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t.columns.ref}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t.columns.label}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t.columns.manufacturer}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t.columns.sellPrice}
                  </th>
                  {summary.needsWarehouse && (
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t.columns.quantity}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {summary.preview.map((row) => (
                  <tr key={row.n} className="border-b last:border-b-0">
                    <td className="px-3 py-1.5 tabular-nums text-muted-foreground">
                      {row.n}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs">
                      {/* A blank ref is the sequence being asked for one
                          (D54), not a gap in the data. */}
                      {row.ref || (
                        <span className="text-muted-foreground">{t.auto}</span>
                      )}
                    </td>
                    <td className="max-w-[18rem] truncate px-3 py-1.5">
                      {row.label}
                    </td>
                    <td className="px-3 py-1.5">{row.manufacturer}</td>
                    <td className="px-3 py-1.5 text-end tabular-nums">
                      {row.sellPrice}
                    </td>
                    {summary.needsWarehouse && (
                      <td className="px-3 py-1.5 text-end tabular-nums">
                        {row.quantity}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {summary.errors.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">{t.problems}</h2>
          <ul className="divide-y rounded-lg border text-sm">
            {summary.errors.map((error) => (
              <li key={error.n} className="flex gap-3 px-3 py-1.5">
                <span className="w-12 shrink-0 tabular-nums text-muted-foreground">
                  {error.n}
                </span>
                <span className="min-w-0">{error.message}</span>
              </li>
            ))}
          </ul>
          {summary.moreErrors > 0 && (
            <p className="text-sm text-muted-foreground">
              {t.moreProblems.replace("{count}", String(summary.moreErrors))}
            </p>
          )}
        </section>
      )}

      {summary.needsWarehouse && (
        <div className="space-y-2 rounded-lg border p-4">
          <Field
            id="import-warehouse"
            label={t.warehouse}
            className="sm:max-w-sm"
          >
            <Select
              id="import-warehouse"
              value={warehouseId}
              disabled={busy}
              onChange={(event) => setWarehouseId(event.target.value)}
            >
              <option value="">{t.warehousePick}</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>

          {/* The piece total is here because it is the number someone notices
              is wrong. A misread thousands separator turning 1,250 into
              1,250,000 is invisible row by row and obvious in a total. */}
          <p className="text-sm">
            {t.stockLine
              .replace("{products}", String(summary.counts.ready))
              .replace("{quantity}", summary.totalQuantity)}
          </p>
          <p className="text-xs text-muted-foreground">{t.stockCheck}</p>
        </div>
      )}

      {summary.counts.ready === 0 && <Banner tone="caution">{t.nothing}</Banner>}

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={() => router.back()}
          disabled={busy}
        >
          {t.back}
        </Button>

        <Button type="button" onClick={commit} disabled={!canCommit}>
          {committing
            ? t.working
            : t.commit.replace("{count}", String(summary.counts.ready))}
        </Button>

        {summary.counts.failed > 0 && (
          <a
            href={errorsHref}
            className="inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <Download className="size-4" aria-hidden />
            {t.download.replace("{count}", String(summary.counts.failed))}
          </a>
        )}
      </div>
    </div>
  );
}

/** Drop the "create it" choices — an empty id means no override at all. */
function prune(map: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(map).filter(([, id]) => id !== ""));
}

function NewNames({
  title,
  hint,
  createLabel,
  names,
  options,
  chosen,
  disabled,
  onChoose,
}: {
  title: string;
  hint: string;
  createLabel: string;
  names: string[];
  options: NamedOption[];
  chosen: Record<string, string>;
  disabled: boolean;
  onChoose: (name: string, id: string) => void;
}) {
  if (names.length === 0) return null;

  return (
    <details className="rounded-lg border" open={names.length <= 6}>
      {/* Collapsed past a handful, because a migration that introduces forty
          brands is normal and forty select boxes is not a review screen. The
          count in the summary is the part that has to be seen. */}
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
        {title}
      </summary>
      <div className="space-y-3 border-t px-4 py-3">
        <p className="text-sm text-muted-foreground">{hint}</p>
        <ul className="space-y-2">
          {names.map((name) => (
            <li
              key={name}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
            >
              <span className="min-w-40 flex-1 truncate text-sm" title={name}>
                {name}
              </span>
              <Select
                aria-label={name}
                className="w-64"
                value={chosen[name] ?? ""}
                disabled={disabled}
                onChange={(event) => onChoose(name, event.target.value)}
              >
                <option value="">{createLabel}</option>
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
