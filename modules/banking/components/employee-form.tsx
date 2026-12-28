"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import {
  FormActions,
  FormError,
  FormGrid,
  FormSection,
} from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { CurrencyField } from "@/components/ui/currency-select";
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
  const mainCurrency = useMainCurrency();
  const t = dict.banking.employee;
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>

      <FormSection title={t.sections.identity}>
        <Field id="ref" label={t.fields.ref}>
          <Input id="ref" name="ref" className="font-mono" defaultValue={initial?.ref ?? nextRef ?? ""} />
          {!initial && <input type="hidden" name="refSuggested" value={nextRef ?? ""} />}
        </Field>
        <FormGrid>
          <Field id="name" label={t.fields.name} error={err("name")}>
            <Input id="name" name="name" dir="rtl" defaultValue={initial?.name ?? ""} />
          </Field>
          <Field id="nameEn" label={t.fields.nameEn}>
            <Input id="nameEn" name="nameEn" dir="ltr" defaultValue={initial?.nameEn ?? ""} />
          </Field>
        </FormGrid>
      </FormSection>

      <FormSection title={t.sections.link}>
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
      </FormSection>

      <FormSection title={t.sections.payroll}>
        <FormGrid>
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
          <CurrencyField
            id="currency"
            name="currency"
            label={t.fields.currency}
            error={err("currency")}
            defaultValue={initial?.currency ?? mainCurrency}
          />
        </FormGrid>
      </FormSection>

      <FormSection title={t.sections.notes}>
        <Field id="note" label={t.fields.note}>
          <Textarea id="note" name="note" defaultValue={initial?.note ?? ""} />
        </Field>
      </FormSection>

      <FormActions>
        <Link
          href={initial ? `/banking/employees/${initial.id}` : "/banking/employees"}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {dict.common.cancel}
        </Link>
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
      </FormActions>
    </form>
  );
}


