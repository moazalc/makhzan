"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { CurrencySelect } from "@/components/ui/currency-select";
import { cn } from "@/lib/utils";
import type { FormState } from "../actions";
import type { EmployeeFormValues } from "../serialize";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;
export type UserOption = { id: string; name: string; email: string };

export function EmployeeForm({
  action,
  initial,
  nextRef,
  users,
}: {
  action: Action;
  initial?: EmployeeFormValues;
  nextRef?: string;
  users: UserOption[];
}) {
  const dict = useDict();
  const t = dict.banking.employee;
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="max-w-3xl space-y-8">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <Section title={t.sections.identity}>
        <Field id="ref" label={t.fields.ref}>
          <Input id="ref" name="ref" className="font-mono" defaultValue={initial?.ref ?? nextRef ?? ""} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="name" label={t.fields.name} error={err("name")}>
            <Input id="name" name="name" dir="rtl" defaultValue={initial?.name ?? ""} />
          </Field>
          <Field id="nameEn" label={t.fields.nameEn}>
            <Input id="nameEn" name="nameEn" dir="ltr" defaultValue={initial?.nameEn ?? ""} />
          </Field>
        </div>
      </Section>

      <Section title={t.sections.link}>
        <Field id="userId" label={t.fields.user} hint={t.fields.userHint}>
          <Select id="userId" name="userId" defaultValue={initial?.userId ?? ""}>
            <option value="">{t.noUser}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {u.email}
              </option>
            ))}
          </Select>
        </Field>
      </Section>

      <Section title={t.sections.payroll}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="baseSalary" label={t.fields.baseSalary} error={err("baseSalary")}>
            <Input
              id="baseSalary"
              name="baseSalary"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
              defaultValue={initial?.baseSalary ?? ""}
            />
          </Field>
          <Field id="currency" label={t.fields.currency} error={err("currency")}>
            <CurrencySelect id="currency" name="currency" defaultValue={initial?.currency ?? "LYD"} />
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
          href={initial ? `/banking/employees/${initial.id}` : "/banking/employees"}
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
