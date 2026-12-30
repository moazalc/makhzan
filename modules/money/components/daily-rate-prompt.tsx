"use client";

import { useActionState, useState } from "react";
import { usePathname } from "next/navigation";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { strongerOf } from "@/lib/currencies";
import { recordDailyRatesAction, type MoneyFormState } from "../actions";
import type { MissingRate } from "../daily";

/** Which way round people quote the pair: the way that reads above one. */
const perMain = (m: MissingRate, main: string) =>
  m.last ? Number(m.last) < 1 : strongerOf(main, m.currency) === main;

/** The last rate as someone would type it, at the six decimals the box takes. */
const asTyped = (m: MissingRate, main: string) => {
  if (!m.last) return "";
  const n = Number(m.last);
  return String(Number((perMain(m, main) ? 1 / n : n).toFixed(6)));
};

/**
 * Asks for today's cash and bank rates until they are in. Each box opens on the
 * last rate, so an unchanged day is one press. Closing only hides it for the
 * page you are on: it comes back on the next one, so a day can't quietly pass on
 * yesterday's rate.
 */
export function DailyRatePrompt({ missing, mainCurrency }: { missing: MissingRate[]; mainCurrency: string }) {
  const dict = useDict();
  const t = dict.money.daily;
  const r = dict.money.rates;
  const errors = r.errors as Record<string, string>;
  const pathname = usePathname();
  // WHERE it was closed: any other path is a page it has not been closed on.
  const [dismissedOn, setDismissedOn] = useState<string | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [state, formAction, pending] = useActionState<MoneyFormState, FormData>(recordDailyRatesAction, {});

  const code = state.errors && Object.values(state.errors)[0]?.[0];

  return (
    <Dialog
      open={dismissedOn !== pathname}
      onOpenChange={(next) => {
        if (!next) setDismissedOn(pathname);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>
        <form action={formAction} className="space-y-4">
          <p className="text-sm text-muted-foreground">{t.intro}</p>
          {code && <ErrorBanner>{errors[code] ?? code}</ErrorBanner>}
          {missing.map((m) => {
            const key = `${m.currency}-${m.type}`;
            const last = asTyped(m, mainCurrency);
            const value = typed[key] ?? last;
            const [unit, quoted] = perMain(m, mainCurrency)
              ? [mainCurrency, m.currency]
              : [m.currency, mainCurrency];
            // A slipped decimal point, not a market move.
            const far = Number(last) > 0 && Number(value) > 0 && Math.abs(Number(value) / Number(last) - 1) > 0.2;
            return (
              <div key={key} className="space-y-1">
                <Label htmlFor={`daily-${key}`}>
                  {m.type === "BANK" ? r.typeBank : r.typeCash} · {m.currency}
                </Label>
                <div className="flex items-center gap-2">
                  <bdi dir="ltr" className="shrink-0 text-sm text-muted-foreground">
                    1 {unit} =
                  </bdi>
                  <Input
                    id={`daily-${key}`}
                    name="rate"
                    inputMode="decimal"
                    autoComplete="off"
                    dir="ltr"
                    className="tabular-nums"
                    value={value}
                    onChange={(e) => setTyped({ ...typed, [key]: e.target.value })}
                  />
                  <span className="shrink-0 text-sm text-muted-foreground">{quoted}</span>
                </div>
                <input type="hidden" name="currency" value={m.currency} />
                <input type="hidden" name="type" value={m.type} />
                <input type="hidden" name="per" value={unit === mainCurrency ? "main" : "currency"} />
                {far && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    {r.deviationWarning.replace("{daily}", last)}
                  </p>
                )}
              </div>
            );
          })}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>{t.later}</DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? t.saving : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
