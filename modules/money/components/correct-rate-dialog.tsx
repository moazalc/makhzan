"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  correctExchangeRateAction,
  rateUsageAction,
  type CorrectionFormState,
} from "../actions";
import type { RateUsageAction, RateUsageRow } from "../service";

// Fix a mistyped rate. Lists the documents that froze the wrong number BEFORE
// anything changes, grouped by what the correction will do to each — the one
// question a person needs answered before pressing the button.

const GROUPS: { action: RateUsageAction; tone: string }[] = [
  { action: "update", tone: "bg-blue-50 text-blue-900 dark:bg-blue-950 dark:text-blue-100" },
  { action: "measure", tone: "bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100" },
  { action: "locked", tone: "bg-orange-50 text-orange-900 dark:bg-orange-950 dark:text-orange-100" },
];

function hrefOf(row: RateUsageRow): string {
  if (row.kind === "order") {
    return row.direction === "SALE"
      ? `/invoices/orders/${row.id}`
      : `/invoices/purchases/orders/${row.id}`;
  }
  return row.direction === "SALE" ? `/invoices/${row.id}` : `/invoices/purchases/${row.id}`;
}

export function CorrectRateDialog({ rateId, entered }: { rateId: string; entered: string }) {
  const dict = useDict();
  const { locale } = useI18n();
  const t = dict.money.rates.correct;
  const errors = dict.money.rates.errors as Record<string, string>;

  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<RateUsageRow[] | null>(null);
  const [loading, startLoading] = useTransition();
  const [state, formAction, pending] = useActionState<CorrectionFormState, FormData>(
    correctExchangeRateAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (!open) return;
    startLoading(async () => setUsage(await rateUsageAction(rateId)));
  }, [open, rateId]);

  useEffect(() => {
    if (state.ok && state.result && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(
        t.done
          .replace("{updated}", String(state.result.updated))
          .replace("{measured}", String(state.result.measured))
          .replace("{locked}", String(state.result.locked)),
      );
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.result, t.done]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code ? (errors[code] ?? code) : undefined;
  };
  const formError = err("_form");
  const rate = (value: string) => formatNumber(value, locale, { maximumFractionDigits: 6 });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>{t.button}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.hint}</DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && <ErrorBanner>{formError}</ErrorBanner>}
          <input type="hidden" name="id" value={rateId} />

          <div className="grid gap-4 sm:grid-cols-[8rem_8rem_1fr]">
            <Field id="entered" label={t.entered}>
              <p
                id="entered"
                className="flex h-9 items-center rounded-md bg-muted px-3 text-sm text-muted-foreground tabular-nums line-through"
              >
                {rate(entered)}
              </p>
            </Field>
            <Field id="rateToBase" label={t.rightRate} error={err("rateToBase")}>
              <Input
                id="rateToBase"
                name="rateToBase"
                inputMode="decimal"
                autoComplete="off"
                className="tabular-nums"
                required
              />
            </Field>
            <Field id="note" label={t.reason} error={err("note")}>
              <Input id="note" name="note" placeholder={t.reasonPlaceholder} required />
            </Field>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">
              {t.affected}
              {usage && usage.length > 0 && ` (${usage.length})`}
            </h3>
            {loading || !usage ? (
              <p className="text-sm text-muted-foreground">{t.loading}</p>
            ) : usage.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.none}</p>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-md border text-sm">
                {GROUPS.map(({ action, tone }) => {
                  const rows = usage.filter((u) => u.action === action);
                  if (rows.length === 0) return null;
                  return (
                    <div key={action}>
                      <p className={`px-3 py-1.5 text-xs font-semibold ${tone}`}>{t[action]}</p>
                      {rows.map((row) => (
                        <div
                          key={`${row.kind}-${row.id}`}
                          className="flex items-center justify-between gap-3 border-t px-3 py-2"
                        >
                          <Link href={hrefOf(row)} className="font-medium hover:underline">
                            {row.label}
                          </Link>
                          <span className="truncate text-muted-foreground">
                            {row.partyName}
                            {row.total !== null &&
                              ` · ${formatMoney(row.total, row.currency, locale)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || loading}>
              {pending ? t.applying : t.apply}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
