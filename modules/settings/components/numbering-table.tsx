"use client";

import { useActionState, useState } from "react";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { renderRef } from "@/lib/sequences";
import { RESET_PERIODS } from "../schema";
import type { SettingsFormState } from "../actions";
import type { SequenceListRow } from "../service";

type Action = (
  state: SettingsFormState,
  formData: FormData,
) => Promise<SettingsFormState>;

// One editable row per document series. A client component rather than a
// StaticTable because of the preview: the whole point is to see what
// "{PREFIX}-{YYYY}-{SEQ}" will actually produce BEFORE saving it, and that
// needs the value as you type. `renderRef` is the same function the server
// allocator uses, so the preview can't disagree with the real thing.
export function NumberingTable({
  action,
  rows,
  canManage,
}: {
  action: Action;
  rows: SequenceListRow[];
  canManage: boolean;
}) {
  const dict = useDict();
  const t = dict.settings.numbering;

  return (
    <div className="overflow-x-auto rounded-lg bg-card ring-1 ring-border">
      <table className="data-grid w-full text-base">
        <thead className="bg-muted text-foreground">
          <tr>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.series}
            </th>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.prefix}
            </th>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.padding}
            </th>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.format}
            </th>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.reset}
            </th>
            <th className="whitespace-nowrap px-4 py-3 text-start text-base font-semibold">
              {t.columns.next}
            </th>
            {canManage && <th className="px-4 py-3.5" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <SequenceRowForm
              key={row.key}
              action={action}
              row={row}
              canManage={canManage}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SequenceRowForm({
  action,
  row,
  canManage,
}: {
  action: Action;
  row: SequenceListRow;
  canManage: boolean;
}) {
  const { locale } = useI18n();
  const dict = useDict();
  const t = dict.settings.numbering;
  const [state, formAction, pending] = useActionState<
    SettingsFormState,
    FormData
  >(action, {});

  const [prefix, setPrefix] = useState(row.prefix);
  const [padding, setPadding] = useState(String(row.padding));
  const [format, setFormat] = useState(row.format);
  const [resetPeriod, setResetPeriod] = useState(row.resetPeriod);

  // The live preview. A malformed padding just falls back to the saved one
  // rather than rendering NaN while the field is mid-edit.
  const now = new Date();
  const pad = /^\d+$/.test(padding) ? Math.min(Number(padding), 12) : row.padding;
  const preview = format.includes("{SEQ}")
    ? renderRef(
        { prefix, padding: pad, format, resetPeriod, nextValue: row.nextValue, periodKey: null },
        row.nextValue,
        now,
        now.getFullYear(),
      )
    : t.formatHint;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const rowError = err("_form") ?? err("format") ?? err("padding") ?? err("prefix");

  return (
    <tr className="border-t border-border align-middle">
      <td className="px-4 py-3.5">
        <div className="font-medium">{locale === "ar" ? row.labelAr : row.labelEn}</div>
        <div className="text-xs text-muted-foreground">{row.key}</div>
        {rowError && <div className="text-xs text-destructive">{rowError}</div>}
        {state.ok && <div className="text-xs text-success">{t.saved}</div>}
      </td>
      <td className="px-4 py-3.5">
        <Input
          form={row.key}
          name="prefix"
          value={prefix}
          onChange={(e) => setPrefix(e.target.value)}
          disabled={!canManage}
          className="w-20"
        />
      </td>
      <td className="px-4 py-3.5">
        <Input
          form={row.key}
          name="padding"
          inputMode="numeric"
          value={padding}
          onChange={(e) => setPadding(e.target.value)}
          disabled={!canManage}
          className="w-16"
        />
      </td>
      <td className="px-4 py-3.5">
        <Input
          form={row.key}
          name="format"
          value={format}
          onChange={(e) => setFormat(e.target.value)}
          disabled={!canManage}
          className="w-48 font-mono"
        />
      </td>
      <td className="px-4 py-3.5">
        <Select
          form={row.key}
          name="resetPeriod"
          value={resetPeriod}
          onChange={(e) =>
            setResetPeriod(e.target.value as SequenceListRow["resetPeriod"])
          }
          disabled={!canManage}
          className="w-28"
        >
          {RESET_PERIODS.map((period) => (
            <option key={period} value={period}>
              {t.reset[period]}
            </option>
          ))}
        </Select>
      </td>
      <td className="px-4 py-3.5">
        {/* nextValue is shown, never edited: rewinding a counter reissues
            invoice numbers. */}
        <div className="font-mono">{preview}</div>
        <div className="text-xs text-muted-foreground">#{row.nextValue}</div>
      </td>
      {canManage && (
        <td className="px-4 py-3.5 text-end">
          {/* The form lives outside the row so the cells' inputs can associate
              with it by id without nesting a <form> inside <tr>, which is not
              valid table markup. */}
          <form id={row.key} action={formAction}>
            <input type="hidden" name="key" value={row.key} />
            <Button type="submit" variant="ghost" size="sm" disabled={pending}>
              {dict.common.save}
            </Button>
          </form>
        </td>
      )}
    </tr>
  );
}
