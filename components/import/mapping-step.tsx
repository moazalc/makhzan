"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useDict } from "@/components/providers/i18n-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Screen 3 (§11.3). Their header on one side, our field on the other.
//
// The three sample values are the whole screen. `الرقم` means nothing;
// `الرقم · 4711130266 · 4711130191` means a part number, and the user answers
// in a second instead of scrolling back to their file to check.
//
// Every proposal is visible and overridable before it does anything, which is
// what licenses the fuzzy matching behind it (D51). A wrong guess costs one
// click here; a guess applied silently costs a catalogue.
// ---------------------------------------------------------------------------

export type MappableField = {
  key: string;
  label: string;
  required?: boolean;
};

export type MappableColumn = {
  index: number;
  header: string;
  samples: string[];
  fieldKey: string | null;
  confidence: "exact" | "guess" | "none";
};

export function MappingStep({
  fields,
  columns,
  /** Everything already in the URL, carried through to the review step. */
  query,
  href,
}: {
  fields: MappableField[];
  columns: MappableColumn[];
  query: Record<string, string>;
  href: string;
}) {
  const dict = useDict();
  const t = dict.productsImport.map;
  const router = useRouter();

  const [mapping, setMapping] = useState<(string | null)[]>(() =>
    columns.map((column) => column.fieldKey),
  );
  const [pending, setPending] = useState(false);

  // A field can be claimed by only one column, exactly as the matcher's greedy
  // pass guarantees — so choosing it here has to take it away from wherever it
  // was, rather than leaving two columns pointed at `label`.
  function choose(position: number, key: string) {
    setMapping((current) =>
      current.map((existing, index) => {
        if (index === position) return key || null;
        return key && existing === key ? null : existing;
      }),
    );
  }

  const chosen = useMemo(
    () => new Set(mapping.filter((key): key is string => key !== null)),
    [mapping],
  );

  const missing = fields.filter((field) => field.required && !chosen.has(field.key));
  const unusedOptional = fields.filter(
    (field) => !field.required && !chosen.has(field.key),
  );
  const ignored = mapping.filter((key) => key === null).length;
  const quantityMapped = chosen.has("quantity");

  function submit() {
    setPending(true);
    const params = new URLSearchParams(query);
    params.set("step", "review");
    params.set("map", mapping.map((key) => key ?? "").join(","));
    router.push(`${href}?${params.toString()}`);
  }

  return (
    <div className="space-y-5">
      <p className="max-w-prose text-sm text-muted-foreground">{t.intro}</p>

      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t.yourColumn}
              </th>
              <th scope="col" className="w-72 px-3 py-2 text-start font-medium">
                {t.ourField}
              </th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column, position) => {
              const current = mapping[position];
              const guessed = column.confidence === "guess" && current === column.fieldKey;

              return (
                <tr
                  key={column.index}
                  className={cn(
                    "border-b align-top last:border-b-0",
                    // An ignored column is not an error — most files carry a
                    // few — so it recedes rather than being flagged.
                    current === null && "text-muted-foreground",
                  )}
                >
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {column.header ||
                          t.unnamed.replace("{n}", String(column.index + 1))}
                      </span>
                      {guessed && (
                        <Badge variant="outline" className="text-xs">
                          {t.guess}
                        </Badge>
                      )}
                    </div>
                    <p
                      className="mt-0.5 truncate text-xs text-muted-foreground"
                      title={column.samples.join(" · ")}
                    >
                      {column.samples.length
                        ? column.samples.join(" · ")
                        : t.noSamples}
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    <Select
                      aria-label={column.header}
                      value={current ?? ""}
                      onChange={(event) => choose(position, event.target.value)}
                    >
                      <option value="">{t.ignore}</option>
                      {fields.map((field) => (
                        <option
                          key={field.key}
                          value={field.key}
                          // Greyed rather than removed: a field taken by
                          // another column has to stay visible, or the list
                          // silently shortens as the user works down it.
                          disabled={chosen.has(field.key) && current !== field.key}
                        >
                          {field.label}
                          {field.required ? " *" : ""}
                        </option>
                      ))}
                    </Select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {quantityMapped && <Banner tone="info">{t.quantityHint}</Banner>}

      <div className="space-y-1 text-sm text-muted-foreground">
        {ignored > 0 && <p>{t.ignored.replace("{count}", String(ignored))}</p>}
        {/* One line for all of them, not a flag per row: an import that fills
            twelve of forty fields is normal, and forty warnings would bury the
            one that matters. */}
        {unusedOptional.length > 0 && (
          <p>
            {t.unusedFields.replace(
              "{fields}",
              unusedOptional.map((field) => field.label).join(", "),
            )}
          </p>
        )}
      </div>

      {missing.length > 0 && (
        <Banner tone="caution">
          {t.missingRequired.replace(
            "{fields}",
            missing.map((field) => field.label).join(", "),
          )}
        </Banner>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => router.back()}
          disabled={pending}
        >
          {t.back}
        </Button>
        <Button
          type="button"
          onClick={submit}
          disabled={missing.length > 0 || pending}
        >
          {t.continue}
        </Button>
      </div>
    </div>
  );
}
