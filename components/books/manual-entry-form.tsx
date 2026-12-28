"use client";

import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useCurrencies, useDict, useI18n } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormActions, FormError, FormGrid } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { entryTotals, lineMain, type ManualLine } from "@/modules/books/manual-math";
import { postManualEntryAction, ratesForDateAction, type BooksFormState } from "@/modules/books/actions";

export type AccountChoice = { id: string; code: string; name: string; nameEn: string | null };

type Currency = ManualLine["currency"];

/** `rateEdited`: the user typed this rate, so a date change leaves it alone. */
type Row = ManualLine & { key: number; rateEdited: boolean };

/**
 * The manual journal entry form (plan Decisions 2, 4, 16). `rates` are units of
 * each currency per one of the main currency for today, as strings; a missing one leaves the rate
 * box empty for the user. The balance is shown live from the same arithmetic
 * the server posts with; the server still has the final word.
 */
export function ManualEntryForm({
  accounts,
  rates: initialRates,
}: {
  accounts: AccountChoice[];
  rates: Partial<Record<Currency, string | null>>;
}) {
  const dict = useDict();
  const { locale, mainCurrency: main } = useI18n();
  const currencies: Currency[] = useCurrencies();
  const manyCurrencies = currencies.length > 1;
  const t = dict.books.manual;
  const today = new Date().toISOString().slice(0, 10);
  const [state, formAction, pending] = useActionState<BooksFormState, FormData>(postManualEntryAction, {});

  const blank = (key: number, side: ManualLine["side"]): Row => ({ key, accountId: "", side, amount: "", currency: main, rate: "", rateEdited: false });
  const [rows, setRows] = useState<Row[]>(() => [blank(1, "DEBIT"), blank(2, "CREDIT")]);
  const [nextKey, setNextKey] = useState(3);
  // Controlled only to survive the form reset React 19 runs after a failed submit.
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");

  const [rates, setRates] = useState(initialRates);
  // The latest date change wins; a slow earlier answer is dropped.
  const request = useRef(0);
  const changeDate = (value: string) => {
    setDate(value);
    const mine = ++request.current;
    void ratesForDateAction(value).then((next) => {
      if (mine !== request.current) return;
      setRates(next);
      setRows((all) =>
        all.map((r) => (r.currency === main || r.rateEdited ? r : { ...r, rate: next[r.currency] ?? "" })),
      );
    });
  };

  const update = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setCurrency = (key: number, currency: Currency) =>
    update(key, { currency, rate: currency === main ? "" : (rates[currency] ?? ""), rateEdited: false });
  const addLine = () => {
    setRows((all) => [...all, blank(nextKey, "DEBIT")]);
    setNextKey(nextKey + 1);
  };

  const totals = entryTotals(rows, main);
  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code ? ((dict.books.errors as Record<string, string>)[code] ?? code) : undefined;
  };
  const accountLabel = (a: AccountChoice) => `${a.code} ${locale === "ar" ? a.name : (a.nameEn ?? a.name)}`;
  const fixed = (d: { toFixed: (n: number) => string }) => d.toFixed(2);

  const payload = JSON.stringify(
    rows.map(({ accountId, side, amount, currency, rate }) => ({ accountId, side, amount, currency, rate: currency === main ? "1" : rate })),
  );

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{err("_form") ?? err("lines")}</FormError>
      <input type="hidden" name="lines" value={payload} />

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="date">{t.date}</Label>
          <Input id="date" name="date" type="date" max={today} value={date} onChange={(e) => changeDate(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t.dateHint}</p>
          {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
        </div>
      </FormGrid>

      <div className="space-y-2">
        <Label htmlFor="reason">{t.reason}</Label>
        <Textarea id="reason" name="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
      </div>

      <div className="space-y-3">
        <h2 className="text-base font-medium">{t.lines}</h2>
        <div className="overflow-x-auto">
          <table className="data-grid w-full">
            <thead>
              <tr>
                <th>{t.account}</th>
                <th>{t.side}</th>
                <th>{t.amount}</th>
                {manyCurrencies && (
                  <>
                    <th>{t.currency}</th>
                    <th>{t.rate.replace("{currency}", main)}</th>
                  </>
                )}
                <th className="text-end">{main}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const usd = lineMain(r, main);
                return (
                  <tr key={r.key}>
                    <td className="min-w-48">
                      <Select
                        name="line-account"
                        aria-label={t.account}
                        value={r.accountId}
                        onChange={(e) => update(r.key, { accountId: e.target.value })}
                      >
                        <option value="">{t.pickAccount}</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {accountLabel(a)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td>
                      <Select
                        name="line-side"
                        aria-label={t.side}
                        value={r.side}
                        onChange={(e) => update(r.key, { side: e.target.value as ManualLine["side"] })}
                      >
                        <option value="DEBIT">{t.debit}</option>
                        <option value="CREDIT">{t.credit}</option>
                      </Select>
                    </td>
                    <td>
                      <Input
                        name="line-amount"
                        aria-label={t.amount}
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        autoComplete="off"
                        className="text-end tabular-nums"
                        value={r.amount}
                        onChange={(e) => update(r.key, { amount: e.target.value })}
                      />
                    </td>
                    {manyCurrencies && (
                      <>
                        <td>
                          <Select
                            name="line-currency"
                            aria-label={t.currency}
                            value={r.currency}
                            onChange={(e) => setCurrency(r.key, e.target.value as Currency)}
                          >
                            {currencies.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td>
                          {r.currency !== main && (
                            <Input
                              name="line-rate"
                              aria-label={t.rate.replace("{currency}", main)}
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              autoComplete="off"
                              className="text-end tabular-nums"
                              value={r.rate}
                              onChange={(e) => update(r.key, { rate: e.target.value, rateEdited: true })}
                            />
                          )}
                        </td>
                      </>
                    )}
                    <td className="text-end tabular-nums" data-testid={`line-usd-${i}`}>
                      {usd ? fixed(usd) : ""}
                    </td>
                    <td>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t.removeLine}
                        title={t.removeLine}
                        disabled={rows.length <= 2}
                        onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addLine}>
          <Plus />
          {t.addLine}
        </Button>
      </div>

      <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
        <dt className="text-muted-foreground">{t.totalDebit.replace("{currency}", main)}</dt>
        <dd className="text-end" data-testid="total-debit">
          {fixed(totals.debit)}
        </dd>
        <dt className="text-muted-foreground">{t.totalCredit.replace("{currency}", main)}</dt>
        <dd className="text-end" data-testid="total-credit">
          {fixed(totals.credit)}
        </dd>
        <dt className="font-medium">{t.difference.replace("{currency}", main)}</dt>
        <dd className={cn("text-end font-medium", totals.balanced ? "text-success" : "text-destructive")} data-testid="gap">
          {fixed(totals.gap.abs())}
        </dd>
      </dl>
      <p className={cn("text-sm", totals.balanced ? "text-success" : "text-muted-foreground")}>
        {totals.balanced ? t.balanced : t.unbalanced}
      </p>

      <FormActions>
        <Button type="submit" disabled={pending || !totals.balanced}>
          {t.submit}
        </Button>
        <Link href="/books/journal" className={cn(buttonVariants({ variant: "outline" }))}>
          {dict.common.cancel}
        </Link>
      </FormActions>
    </form>
  );
}
