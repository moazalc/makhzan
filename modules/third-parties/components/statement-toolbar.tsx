"use client";

import { Printer, X } from "lucide-react";
import Link from "next/link";
import { useTableUrl } from "@/components/data-table/use-table-url";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { buttonVariants } from "@/components/ui/button";
import { DataTableExport } from "@/components/data-table/data-table-export";
import { cn } from "@/lib/utils";
import {
  statementSearchParams,
  type StatementUrlParams,
} from "../statement-params";

/**
 * The statement's controls: the date range it covers, and whether each row
 * shows the exchange rate frozen on it.
 *
 * State goes in the URL through the same `useTableUrl` write-path the tables
 * use, so a statement for a given period is a shareable link and survives a
 * reload — which matters here more than on a list, because "the statement I
 * sent the customer" needs to be reproducible.
 */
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
  labels: {
    from: string;
    to: string;
    currency: string;
    direction: string;
    all: string;
    receivable: string;
    payable: string;
    hideSettled: string;
    showRates: string;
    showLinks: string;
    reset: string;
    print: string;
  };
}) {
  const updateUrl = useTableUrl();
  const { from, to, currency, direction, hideSettled, showRates, showLinks } = url;
  const anyActive =
    Boolean(from || to || currency || direction) || hideSettled || showRates || showLinks;

  return (
    <div className="flex flex-wrap items-end gap-4">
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

      <div className="flex items-center gap-2 pb-2.5">
        <Checkbox
          id="statement-settled"
          checked={hideSettled}
          onCheckedChange={(checked) => updateUrl({ settled: checked ? "1" : null })}
        />
        <Label htmlFor="statement-settled" className="font-normal">
          {labels.hideSettled}
        </Label>
      </div>

      <div className="flex items-center gap-2 pb-2.5">
        <Checkbox
          id="statement-rates"
          checked={showRates}
          onCheckedChange={(checked) => updateUrl({ rates: checked ? "1" : null })}
        />
        <Label htmlFor="statement-rates" className="font-normal">
          {labels.showRates}
        </Label>
      </div>

      {/* Off by default, like the rates beside it: this reveals which of OUR
          accounts settled each row, which belongs on the internal view and not
          on the sheet a customer is handed. */}
      <div className="flex items-center gap-2 pb-2.5">
        <Checkbox
          id="statement-links"
          checked={showLinks}
          onCheckedChange={(checked) => updateUrl({ links: checked ? "1" : null })}
        />
        <Label htmlFor="statement-links" className="font-normal">
          {labels.showLinks}
        </Label>
      </div>

      {anyActive && (
        <button
          type="button"
          onClick={() =>
            updateUrl({
              from: null,
              to: null,
              currency: null,
              direction: null,
              settled: null,
              rates: null,
              links: null,
            })
          }
          className="flex items-center gap-1 rounded-md px-2 py-1 pb-2.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
          {labels.reset}
        </button>
      )}

      {/* Pushed to the end: the same export menu the lists use, reading the same
          query string, so the file is the statement currently on screen. The
          party id comes from the route, not the URL, so it is passed through. */}
      <div className="ms-auto flex items-center gap-2 pb-2.5">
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
  );
}
