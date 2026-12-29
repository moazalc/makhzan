"use client";

import { useActionState, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { CurrencyField } from "@/components/ui/currency-select";
import { cn } from "@/lib/utils";
import { AccountColorPicker } from "./account-color-picker";
import type { FormState } from "../actions";
import type { AccountFormValues } from "../serialize";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

const TYPES = ["CASH", "CURRENT", "SAVINGS"] as const;

export function AccountForm({
  action,
  initial,
  nextRef,
  currencyLocked = false,
}: {
  action: Action;
  initial?: AccountFormValues;
  nextRef?: string;
  /** Money has moved in it, so its currency is fixed. */
  currencyLocked?: boolean;
}) {
  const dict = useDict();
  const mainCurrency = useMainCurrency();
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
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>

      <FormSection title={t.sections.identity}>
        <Field id="ref" label={t.fields.ref} hint={t.refHint}>
          <Input
            id="ref"
            name="ref"
            className="font-mono"
            defaultValue={initial?.ref ?? nextRef ?? ""}
          />
          {!initial && <input type="hidden" name="refSuggested" value={nextRef ?? ""} />}
        </Field>
        <FormGrid>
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
          <CurrencyField
            id="currency"
            // A disabled box posts nothing, so a locked one leaves that to the hidden input.
            name={currencyLocked ? undefined : "currency"}
            disabled={currencyLocked}
            label={t.fields.currency}
            hint={currencyLocked ? t.fields.currencyLockedHint : undefined}
            error={err("currency")}
            defaultValue={initial?.currency ?? mainCurrency}
          />
          {currencyLocked && <input type="hidden" name="currency" value={initial?.currency} />}
        </FormGrid>
        <Field id="color" label={t.fields.color} hint={t.fields.colorHint}>
          <AccountColorPicker defaultValue={initial?.color} />
        </Field>
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox name="isDefault" value="on" defaultChecked={initial?.isDefault ?? false} />
          {t.fields.isDefault}
        </Label>
      </FormSection>

      {showBank && (
        <FormSection title={t.sections.bank}>
          <FormGrid>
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
          </FormGrid>
        </FormSection>
      )}

      {/* Opening balance (رصيد اول المدة) is a create-time concept only. */}
      {!initial && (
        <FormSection title={t.sections.opening}>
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
        </FormSection>
      )}

      <FormSection title={t.sections.limits}>
        <FormGrid>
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
        </FormGrid>
      </FormSection>

      <FormSection title={t.sections.notes}>
        <Field id="note" label={t.fields.note}>
          <Textarea id="note" name="note" defaultValue={initial?.note ?? ""} />
        </Field>
      </FormSection>

      <FormActions>
        <Link
          href={initial ? `/banking/${initial.id}` : "/banking"}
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


