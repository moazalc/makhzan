"use client";

import { useState } from "react";
import { Printer, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useTableUrl } from "@/components/data-table/use-table-url";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DataTableExport } from "@/components/data-table/data-table-export";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { cn } from "@/lib/utils";
import {
  statementSearchParams,
  type StatementUrlParams,
} from "../statement-params";

// ---------------------------------------------------------------------------
// The statement's controls (2026-09-22 redesign).
//
// The period is picked from presets — "last month", "this year" — because that
// is what nearly every statement is asked for, and typing two dates for it was
// the toolbar's main job. A preset only WRITES `from`/`to`: the URL means what
// it always meant, so a link, the print route and the export are unchanged.
//
// The rarely-used toggles (hide settled, rates, settlement details, notes) live
// behind one "View" menu; the controls that change WHICH money is shown
// (currency, side) stay in sight.
// ---------------------------------------------------------------------------

type Preset = "thisMonth" | "lastMonth" | "threeMonths" | "thisYear" | "all";
const PRESETS: Preset[] = ["thisMonth", "lastMonth", "threeMonths", "thisYear", "all"];

const pad = (n: number) => String(n).padStart(2, "0");
const civil = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The window a preset stands for, as the yyyy-mm-dd pair the URL carries. */
export function presetRange(preset: Preset, today: Date): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (preset) {
    case "thisMonth":
      return { from: civil(new Date(y, m, 1)), to: civil(today) };
    case "lastMonth":
      return { from: civil(new Date(y, m - 1, 1)), to: civil(new Date(y, m, 0)) };
    case "threeMonths":
      // This month and the two before it, whole — "the last quarter's worth".
      return { from: civil(new Date(y, m - 2, 1)), to: civil(today) };
    case "thisYear":
      return { from: civil(new Date(y, 0, 1)), to: civil(today) };
    case "all":
      return { from: "", to: "" };
  }
}

export function StatementToolbar({
  partyId,
  url,
  currencies,
  labels,
}: {
  partyId: string;
  /** The filters as the server parsed them — one reading of the URL, not two. */
  url: StatementUrlParams;
  /** Only the currencies this party has actually moved — see the note below. */
  currencies: string[];
  labels: Dictionary["thirdParties"]["statement"]["toolbar"];
}) {
  const updateUrl = useTableUrl();
  const { from, to, currency, direction, hideSettled, showRates, showLinks, showNotes } = url;

  const today = new Date();
  const active = PRESETS.find((p) => {
    const range = presetRange(p, today);
    return range.from === from && range.to === to;
  });
  // A range no preset produces is a custom one, so its dates are shown.
  const [customOpen, setCustomOpen] = useState(false);
  const showCustom = customOpen || !active;
  const anyFilter =
    Boolean(from || to || currency || direction) || hideSettled || showRates || showLinks || showNotes;

  const pick = (preset: Preset) => {
    setCustomOpen(false);
    const range = presetRange(preset, today);
    updateUrl({ from: range.from || null, to: range.to || null });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <PresetChip key={p} active={!customOpen && active === p} onClick={() => pick(p)}>
            {labels.presets[p]}
          </PresetChip>
        ))}
        <PresetChip active={showCustom} onClick={() => setCustomOpen(true)}>
          {labels.presets.custom}
        </PresetChip>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {showCustom && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="statement-from">{labels.from}</Label>
              <Input
                id="statement-from"
                type="date"
                value={from}
                className="w-auto"
                onChange={(event) => updateUrl({ from: event.target.value || null })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="statement-to">{labels.to}</Label>
              <Input
                id="statement-to"
                type="date"
                value={to}
                className="w-auto"
                onChange={(event) => updateUrl({ to: event.target.value || null })}
              />
            </div>
          </>
        )}

        {/* Offered only when there is a choice to make. A party who has only ever
            traded in dinars gets no currency dropdown — a filter with one option
            is furniture. */}
        {currencies.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor="statement-currency">{labels.currency}</Label>
            <Select
              id="statement-currency"
              value={currency}
              className="w-auto"
              onChange={(event) => updateUrl({ currency: event.target.value || null })}
            >
              <option value="">{labels.all}</option>
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="statement-direction">{labels.direction}</Label>
          <Select
            id="statement-direction"
            value={direction}
            className="w-auto"
            onChange={(event) => updateUrl({ direction: event.target.value || null })}
          >
            <option value="">{labels.all}</option>
            <option value="RECEIVABLE">{labels.receivable}</option>
            <option value="PAYABLE">{labels.payable}</option>
          </Select>
        </div>

        {anyFilter && (
          <button
            type="button"
            onClick={() => {
              setCustomOpen(false);
              updateUrl({
                from: null,
                to: null,
                currency: null,
                direction: null,
                settled: null,
                rates: null,
                links: null,
                notes: null,
              });
            }}
            className="flex items-center gap-1 rounded-md px-2 py-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
            {labels.reset}
          </button>
        )}

        <div className="ms-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
              <SlidersHorizontal />
              {labels.view}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuCheckboxItem
                checked={hideSettled}
                onCheckedChange={(checked) => updateUrl({ settled: checked ? "1" : null })}
              >
                {labels.hideSettled}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={showRates}
                onCheckedChange={(checked) => updateUrl({ rates: checked ? "1" : null })}
              >
                {labels.showRates}
              </DropdownMenuCheckboxItem>
              {/* Off by default: this reveals which of OUR accounts settled each
                  row, which belongs on the internal view and not on the sheet a
                  customer is handed. */}
              <DropdownMenuCheckboxItem
                checked={showLinks}
                onCheckedChange={(checked) => updateUrl({ links: checked ? "1" : null })}
              >
                {labels.showLinks}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={showNotes}
                onCheckedChange={(checked) => updateUrl({ notes: checked ? "1" : null })}
              >
                {labels.showNotes}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Carries the current filters to the print route, so what comes out of
              the printer is the statement being looked at. */}
          <Link
            href={`/third-parties/${partyId}/statement?${statementSearchParams(url)}`}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <Printer className="size-4" />
            {labels.print}
          </Link>
          <DataTableExport resource="party-statement" params={{ partyId }} />
        </div>
      </div>
    </div>
  );
}

function PresetChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
        active ? "border-foreground bg-foreground text-background" : "hover:border-ring",
      )}
    >
      {children}
    </button>
  );
}
