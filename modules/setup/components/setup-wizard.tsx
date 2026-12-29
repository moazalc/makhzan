"use client";

import { useState, useTransition } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CURRENCIES, getCurrency, strongerOf, type CurrencyCode } from "@/lib/currencies";
import { rate as rateSchema } from "@/modules/money/schema";
import { CALENDARS, TIMEZONES } from "@/modules/settings/schema";
import type { SetupRaw } from "../schema";

type Other = { currency: CurrencyCode; rate: string; bankRate: string; per: "main" | "currency" };
type Initial = { name: string; nameAr: string; timezone: string; weekStartDay: string; calendar: string };

const STEPS = ["company", "dates", "main", "others", "review"] as const;

/** Five short steps, kept here until the last one saves them all together. */
export function SetupWizard({
  action,
  initial,
}: {
  action: (raw: SetupRaw) => Promise<{ error: string } | undefined>;
  initial: Initial;
}) {
  const { dict, locale } = useI18n();
  const t = dict.setup;
  const p = dict.settings.preferences;
  const rates = dict.money.rates;

  const [step, setStep] = useState(0);
  const [form, setForm] = useState(initial);
  const [main, setMain] = useState<CurrencyCode | "">("");
  const [others, setOthers] = useState<Other[]>([]);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const set = (patch: Partial<Initial>) => setForm({ ...form, ...patch });
  const message = (code: string) => (t.errors as Record<string, string>)[code] ?? t.errors.UNKNOWN;
  const currencyName = (code: string) => {
    const c = getCurrency(code);
    return `${c.code} — ${locale === "ar" ? c.nameAr : c.nameEn}`;
  };
  /** "How many LYD to one USD?", whichever way round this one is asked. */
  const pair = (o: Other) => (o.per === "main" ? [main, o.currency] : [o.currency, main]);

  const nameError = form.name.trim() ? undefined : message("REQUIRED");
  const mainError = main ? undefined : message("PICK_ONE");
  const badRate = (typed: string) => {
    const result = rateSchema.safeParse(typed);
    return result.success ? undefined : message(result.error.issues[0].message);
  };
  const rateError = (o: Other) => badRate(o.rate);
  const bankRateError = (o: Other) => (o.bankRate.trim() ? badRate(o.bankRate) : undefined);
  const valid = [!nameError, true, !mainError, others.every((o) => !rateError(o) && !bankRateError(o)), true][step];

  function go(to: number) {
    setError(undefined);
    setChecked(false);
    setStep(to);
  }

  function pickMain(code: CurrencyCode) {
    if (code === main) return;
    setMain(code);
    // Every rate typed so far was into the old one.
    setOthers([]);
  }

  function toggle(currency: CurrencyCode, on: boolean) {
    if (!on) return setOthers(others.filter((o) => o.currency !== currency));
    const per = main && strongerOf(main, currency) === main ? "main" : "currency";
    setOthers([...others, { currency, rate: "", bankRate: "", per }]);
  }

  const patchOther = (currency: CurrencyCode, patch: Partial<Other>) =>
    setOthers(others.map((o) => (o.currency === currency ? { ...o, ...patch } : o)));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid) return setChecked(true);
    if (step < STEPS.length - 1) return go(step + 1);
    if (!main) return;
    startTransition(async () => {
      const result = await action({
        ...form,
        calendar: form.calendar as SetupRaw["calendar"],
        mainCurrency: main,
        others,
      });
      if (result) setError(message(result.error));
    });
  }

  const name = STEPS[step];

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <div className="space-y-1.5">
        <p className="text-sm text-muted-foreground">
          {t.step.replace("{n}", String(step + 1)).replace("{total}", String(STEPS.length))}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{t.steps[name].title}</h1>
        <p className="text-muted-foreground">{t.steps[name].hint}</p>
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      <Card>
        <CardContent className="space-y-5">
          {name === "company" && (
            <>
              <Field id="name" label={t.fields.name} error={checked ? nameError : undefined}>
                <Input id="name" value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
              </Field>
              <Field id="nameAr" label={t.fields.nameAr}>
                <Input id="nameAr" dir="rtl" value={form.nameAr} onChange={(e) => set({ nameAr: e.target.value })} />
              </Field>
            </>
          )}

          {name === "dates" && (
            <>
              <Field id="timezone" label={p.fields.timezone} hint={p.hints.timezone}>
                <Select id="timezone" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                  {[...new Set([form.timezone, ...TIMEZONES])].map((zone) => (
                    <option key={zone} value={zone}>
                      {zone.replace("_", " ")}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="weekStartDay" label={p.fields.weekStartDay}>
                <Select id="weekStartDay" value={form.weekStartDay} onChange={(e) => set({ weekStartDay: e.target.value })}>
                  {p.weekdays.map((day, i) => (
                    <option key={day} value={i}>
                      {day}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="calendar" label={t.fields.calendar} hint={t.hints.calendar}>
                <Select id="calendar" value={form.calendar} onChange={(e) => set({ calendar: e.target.value })}>
                  {CALENDARS.map((code) => (
                    <option key={code} value={code}>
                      {p.calendars[code]}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}

          {name === "main" && (
            <Field id="mainCurrency" label={p.fields.mainCurrency} hint={t.hints.mainLocked} error={checked ? mainError : undefined}>
              <Select id="mainCurrency" value={main} onChange={(e) => pickMain(e.target.value as CurrencyCode)}>
                <option value="" disabled>
                  {t.pick}
                </option>
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {currencyName(c.code)}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {name === "others" &&
            CURRENCIES.filter((c) => c.code !== main).map((c) => {
              const other = others.find((o) => o.currency === c.code);
              const [unit, quoted] = other ? pair(other) : [];
              return (
                <div key={c.code} className="space-y-3">
                  <Label className="flex items-center gap-2 font-normal">
                    <Checkbox checked={!!other} onCheckedChange={(on) => toggle(c.code, on)} />
                    {currencyName(c.code)}
                  </Label>
                  {other && unit && quoted && (
                    <div className="grid gap-4 ps-6 sm:grid-cols-2">
                      <Field
                        id={`rate-${c.code}`}
                        label={`${rates.typeCash}: ${rates.prompt.replace("{quoted}", quoted).replace("{unit}", unit)}`}
                        error={checked ? rateError(other) : undefined}
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            id={`rate-${c.code}`}
                            inputMode="decimal"
                            autoComplete="off"
                            dir="ltr"
                            className="tabular-nums"
                            value={other.rate}
                            onChange={(e) => patchOther(c.code, { rate: e.target.value })}
                          />
                          <bdi dir="ltr" className="shrink-0 text-sm text-muted-foreground">
                            {quoted}
                          </bdi>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="shrink-0"
                            aria-label={rates.switchDirection}
                            title={rates.switchDirection}
                            onClick={() => patchOther(c.code, { per: other.per === "main" ? "currency" : "main" })}
                          >
                            <ArrowLeftRight className="size-4" />
                          </Button>
                        </div>
                      </Field>
                      <Field
                        id={`bank-rate-${c.code}`}
                        label={`${rates.typeBank} ${t.hints.optional}`}
                        error={checked ? bankRateError(other) : undefined}
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            id={`bank-rate-${c.code}`}
                            inputMode="decimal"
                            autoComplete="off"
                            dir="ltr"
                            className="tabular-nums"
                            value={other.bankRate}
                            onChange={(e) => patchOther(c.code, { bankRate: e.target.value })}
                          />
                          <bdi dir="ltr" className="shrink-0 text-sm text-muted-foreground">
                            {quoted}
                          </bdi>
                        </div>
                      </Field>
                    </div>
                  )}
                </div>
              );
            })}

          {name === "review" && main && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3">
              <Row label={t.fields.name}>{form.name}</Row>
              {form.nameAr.trim() && <Row label={t.fields.nameAr}>{form.nameAr}</Row>}
              <Row label={p.fields.timezone}>{form.timezone.replace("_", " ")}</Row>
              <Row label={p.fields.weekStartDay}>{p.weekdays[Number(form.weekStartDay)]}</Row>
              <Row label={t.fields.calendar}>{p.calendars[form.calendar as keyof typeof p.calendars]}</Row>
              <Row label={p.fields.mainCurrency}>{currencyName(main)}</Row>
              <Row label={p.fields.otherCurrencies}>
                {others.length === 0
                  ? t.none
                  : others.map((o) => {
                      const [unit, quoted] = pair(o);
                      return (
                        <span key={o.currency} className="block">
                          {currencyName(o.currency)}{" "}
                          <bdi dir="ltr" className="text-muted-foreground tabular-nums">
                            1 {unit} = {o.rate.trim()}
                            {o.bankRate.trim() && ` / ${o.bankRate.trim()}`} {quoted}
                          </bdi>
                        </span>
                      );
                    })}
              </Row>
            </dl>
          )}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="outline" disabled={step === 0 || pending} onClick={() => go(step - 1)}>
          {t.back}
        </Button>
        <Button type="submit" disabled={pending}>
          {step < STEPS.length - 1 ? t.next : pending ? t.finishing : t.finish}
        </Button>
      </div>
    </form>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </>
  );
}
