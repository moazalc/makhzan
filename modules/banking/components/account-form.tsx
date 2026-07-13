"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { CurrencySelect } from "@/components/ui/currency-select";
import { cn } from "@/lib/utils";
import type { FormState } from "../actions";
import type { AccountFormValues } from "../serialize";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

const TYPES = ["CASH", "CURRENT", "SAVINGS"] as const;

export function AccountForm({
  action,
  initial,
  nextRef,
}: {
  action: Action;
  initial?: AccountFormValues;
  nextRef?: string;
}) {
  const dict = useDict();
  const t = dict.banking;
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});
  // Bank detail fields only matter for CURRENT / SAVINGS — reveal them then.
  const [type, setType] = useState(initial?.type ?? "CASH");

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");
  const showBank = type !== "CASH";

  return (
    <form action={formAction} className="max-w-3xl space-y-8">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <Section title={t.sections.identity}>
        <Field id="ref" label={t.fields.ref} hint={t.refHint}>
          <Input
            id="ref"
            name="ref"
            className="font-mono"
            defaultValue={initial?.ref ?? nextRef ?? ""}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="name" label={t.fields.name} error={err("name")}>
            <Input id="name" name="name" dir="rtl" defaultValue={initial?.name ?? ""} />
          </Field>
          <Field id="nameEn" label={t.fields.nameEn}>
            <Input id="nameEn" name="nameEn" dir="ltr" defaultValue={initial?.nameEn ?? ""} />
          </Field>
          <Field id="type" label={t.fields.type}>
            <Select
              id="type"
              name="type"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {TYPES.map((v) => (
                <option key={v} value={v}>
                  {t.accountType[v]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="currency" label={t.fields.currency} error={err("currency")}>
            <CurrencySelect
              id="currency"
              name="currency"
              defaultValue={initial?.currency ?? "LYD"}
            />
          </Field>
        </div>
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox name="isDefault" value="on" defaultChecked={initial?.isDefault ?? false} />
          {t.fields.isDefault}
        </Label>
      </Section>

      {showBank && (
        <Section title={t.sections.bank}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="bankName" label={t.fields.bankName}>
              <Input id="bankName" name="bankName" defaultValue={initial?.bankName ?? ""} />
            </Field>
            <Field id="accountNumber" label={t.fields.accountNumber}>
              <Input
                id="accountNumber"
                name="accountNumber"
                defaultValue={initial?.accountNumber ?? ""}
              />
            </Field>
            <Field id="iban" label={t.fields.iban}>
              <Input id="iban" name="iban" defaultValue={initial?.iban ?? ""} />
            </Field>
          </div>
        </Section>
      )}

      {/* Opening balance (رصيد اول المدة) is a create-time concept only. */}
      {!initial && (
        <Section title={t.sections.opening}>
          <Field id="openingBalance" label={t.fields.openingBalance} error={err("openingBalance")}>
            <Input
              id="openingBalance"
              name="openingBalance"
              type="text"
              inputMode="decimal"
              className="max-w-xs text-end tabular-nums"
              autoComplete="off"
              placeholder="0.00"
            />
          </Field>
        </Section>
      )}

      <Section title={t.sections.limits}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="minAllowed"
            label={t.fields.minAllowed}
            hint={t.fields.minAllowedHint}
            error={err("minAllowed")}
          >
            <Input
              id="minAllowed"
              name="minAllowed"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
              placeholder="0.00"
              defaultValue={initial?.minAllowed ?? ""}
            />
          </Field>
          <Field
            id="minThreshold"
            label={t.fields.minThreshold}
            hint={t.fields.minThresholdHint}
            error={err("minThreshold")}
          >
            <Input
              id="minThreshold"
              name="minThreshold"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
              placeholder="0.00"
              defaultValue={initial?.minThreshold ?? ""}
            />
          </Field>
        </div>
      </Section>

      <Section title={t.sections.notes}>
        <Field id="note" label={t.fields.note}>
          <Textarea id="note" name="note" defaultValue={initial?.note ?? ""} />
        </Field>
      </Section>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
        <Link
          href={initial ? `/banking/${initial.id}` : "/banking"}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="mb-3 text-sm font-semibold text-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id?: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
