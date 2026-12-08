"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { CURRENCIES } from "@/lib/currencies";
import { formatMoney } from "@/lib/format";
import { Button, buttonVariants } from "@/components/ui/button";
import { Banner } from "@/components/ui/banner";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CategoryDialog } from "@/modules/banking/components/category-dialog";
import {
  TABLE,
  TABLE_FRAME,
  TABLE_HEAD,
  TD,
  TH,
  TR,
} from "@/components/data-table/table-chrome";
import { cn } from "@/lib/utils";
import {
  createLandedCostAction,
  updateLandedCostAction,
  type FormState,
} from "../actions";

export type CostCategoryOption = { id: string; name: string; nameEn: string | null };

export type CostRow = {
  label: string;
  categoryId: string;
  amount: string;
  currency: string;
  exchangeRate: string;
};

// Present only when correcting an existing document rather than raising one.
export type LandedCostEdit = {
  id: string;
  containerNo: string;
  note: string;
  date: string;
  lines: CostRow[];
};

const blankRow = (currency: string): CostRow => ({
  label: "",
  categoryId: "",
  amount: "",
  currency,
  exchangeRate: "1",
});

// Numbers straight off a form are text, and a half-typed "1." must not crash the
// running total — an unparseable field simply contributes nothing until it's
// finished.
const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// The cost document for one shipment: freight, customs, clearing, the truck.
// Every row converts into the BASE currency through its own rate (Phase 3.5), so
// a USD freight bill and an LYD customs bill can sit on the same حاوية and the
// 1,500 LYD customs bill is stored as 1,500 LYD rather than being converted into
// the invoice's dollars and back again. The running multiplier is shown live
// because it, not the total, is what actually reaches the products.
export function LandedCostBuilder({
  heading,
  invoiceId,
  invoiceRef,
  baseCurrency,
  invoiceNetBase,
  categories,
  canCreateCategory,
  backHref,
  edit,
  received = false,
  today,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  invoiceId: string;
  invoiceRef: string;
  /** The conversion target for every row, and the document's own denomination. */
  baseCurrency: string;
  /** The invoice's pre-tax net IN BASE — the multiplier's denominator. */
  invoiceNetBase: string;
  categories: CostCategoryOption[];
  canCreateCategory?: boolean;
  backHref: string;
  edit?: LandedCostEdit;
  /**
   * The goods are already received (books 3d). A change is still allowed, but
   * the server dates it today (create) or keeps the document's date (edit), so
   * the date is shown, not editable.
   */
  received?: boolean;
  /** Today as yyyy-mm-dd: what a new cost is dated once the goods are received. */
  today?: string;
}) {
  const { locale, dict } = useI18n();
  const t = dict.purchases.landedCosts;

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    edit ? updateLandedCostAction : createLandedCostAction,
    {},
  );

  const [containerNo, setContainerNo] = useState(edit?.containerNo ?? "");
  const [date, setDate] = useState(edit?.date ?? (received ? (today ?? "") : ""));
  const [note, setNote] = useState(edit?.note ?? "");
  const [rows, setRows] = useState<CostRow[]>(edit?.lines ?? [blankRow(baseCurrency)]);
  // Categories created from the shortcut below. They're merged in locally rather
  // than waited for from the server, because re-fetching this page would throw
  // away the cost rows already typed into it. A Server Action still triggers a
  // refresh of this page's own data underneath us, so `categories` can end up
  // containing the same row `added` already has — de-duped by id below.
  const [added, setAdded] = useState<CostCategoryOption[]>([]);
  const options = useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    for (const c of added) byId.set(c.id, c);
    return [...byId.values()];
  }, [categories, added]);

  const patch = (i: number, next: Partial<CostRow>) =>
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...next } : r)));

  const { total, rate } = useMemo(() => {
    const sum = rows.reduce((s, r) => s + num(r.amount) * num(r.exchangeRate), 0);
    const net = num(invoiceNetBase);
    return { total: sum, rate: net > 0 ? (net + sum) / net : 1 };
  }, [rows, invoiceNetBase]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  const payload = JSON.stringify({
    invoiceId,
    containerNo,
    date,
    note,
    lines: rows,
  });

  const categoryName = (c: CostCategoryOption) =>
    locale === "ar" ? c.name : c.nameEn || c.name;

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      {/* Header rendered here — its buttons read this component's state. */}
      <PageHeader
        {...heading}
        meta={<p className="text-sm text-muted-foreground">{invoiceRef}</p>}
        actions={
          <PageActions
            secondary={
              <Link href={backHref} className={cn(buttonVariants({ variant: "outline" }))}>
                {dict.common.cancel}
              </Link>
            }
            primary={
              <Button type="submit" disabled={pending || rows.length === 0}>
                {edit ? t.saveChanges : t.submit}
              </Button>
            }
          />
        }
      />
      {edit && <input type="hidden" name="landedCostId" value={edit.id} />}

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {received && <Banner tone="info">{t.receivedBanner}</Banner>}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="lc-container">{t.containerNo}</Label>
          <Input
            id="lc-container"
            value={containerNo}
            onChange={(e) => setContainerNo(e.target.value)}
            autoComplete="off"
            placeholder={t.containerNoHint}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lc-date">{t.date}</Label>
          <Input
            id="lc-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            readOnly={received}
          />
          {received && !edit && <p className="text-xs text-muted-foreground">{t.dateToday}</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="lc-note">{t.note}</Label>
          <Input
            id="lc-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>

      {/* A cost line often needs a category nobody has entered yet ("تخليص",
          "أرضيات"). Sending the user to the banking module for it would cost them
          everything typed here, so the same dialog is opened in place. */}
      {canCreateCategory && (
        <div className="flex justify-end">
          <CategoryDialog
            variant="outline"
            onCreated={(c) => setAdded((prev) => [...prev, c])}
          />
        </div>
      )}

      <div className={TABLE_FRAME}>
        <table className={TABLE}>
          <thead className={TABLE_HEAD}>
            <tr>
              <th className={TH}>{t.cols.label}</th>
              <th className={TH}>{t.cols.category}</th>
              <th className={cn(TH, "text-end")}>{t.cols.amount}</th>
              <th className={TH}>{t.cols.currency}</th>
              <th className={cn(TH, "text-end")}>{t.cols.rate}</th>
              <th className={cn(TH, "text-end")}>
                {t.cols.converted} ({baseCurrency})
              </th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              // A row already in the base currency has nothing to convert;
              // the rate is pinned at 1 rather than left editable, so it can't
              // be set to something meaningless.
              const same = r.currency === baseCurrency;
              return (
                <tr key={i} className={TR}>
                  <td className={TD}>
                    <Input
                      value={r.label}
                      onChange={(e) => patch(i, { label: e.target.value })}
                      autoComplete="off"
                      placeholder={t.labelHint}
                    />
                  </td>
                  <td className={TD}>
                    <Select
                      value={r.categoryId}
                      onChange={(e) => patch(i, { categoryId: e.target.value })}
                    >
                      <option value="">—</option>
                      {options.map((c) => (
                        <option key={c.id} value={c.id}>
                          {categoryName(c)}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className={TD}>
                    <Input
                      value={r.amount}
                      onChange={(e) => patch(i, { amount: e.target.value })}
                      inputMode="decimal"
                      className="text-end tabular-nums"
                      autoComplete="off"
                    />
                  </td>
                  <td className={TD}>
                    <Select
                      value={r.currency}
                      onChange={(e) =>
                        patch(i, {
                          currency: e.target.value,
                          // Switching back to the base currency resets a
                          // stale rate that would otherwise be silently ignored.
                          exchangeRate: e.target.value === baseCurrency ? "1" : r.exchangeRate,
                        })
                      }
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className={TD}>
                    <Input
                      value={same ? "1" : r.exchangeRate}
                      onChange={(e) => patch(i, { exchangeRate: e.target.value })}
                      disabled={same}
                      inputMode="decimal"
                      className="text-end tabular-nums"
                      autoComplete="off"
                    />
                  </td>
                  <td className={cn(TD, "text-end tabular-nums")}>
                    {formatMoney(num(r.amount) * num(r.exchangeRate), baseCurrency, locale)}
                  </td>
                  <td className={TD}>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label={t.delete}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Button type="button" variant="outline" size="sm" onClick={() => setRows((p) => [...p, blankRow(baseCurrency)])}>
        <Plus />
        {t.addRow}
      </Button>

      {/* The multiplier is the point of the whole screen — the total is just how
          it got there — so it leads and is stated in words underneath. */}
      <div className="flex flex-wrap items-end justify-between gap-6 rounded-lg ring-1 ring-foreground/10 p-4">
        <div>
          <p className="text-xs text-muted-foreground">{t.total}</p>
          <p className="text-lg font-semibold tabular-nums">
            {formatMoney(total, baseCurrency, locale)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t.invoiceNet}</p>
          <p className="text-lg font-semibold tabular-nums">
            {formatMoney(num(invoiceNetBase), baseCurrency, locale)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t.rate}</p>
          <p className="text-lg font-semibold tabular-nums">×{rate.toFixed(4)}</p>
          <p className="text-xs text-muted-foreground">{t.rateHint}</p>
        </div>
      </div>

    </form>
  );
}
