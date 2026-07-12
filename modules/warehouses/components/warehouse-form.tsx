"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { CountrySelect } from "@/components/ui/country-select";
import { cn } from "@/lib/utils";
import type { FormState } from "../actions";
import type { WarehouseFormValues } from "../serialize";

type Action = (state: FormState, formData: FormData) => Promise<FormState>;

export function WarehouseForm({
  action,
  initial,
  nextRef,
}: {
  action: Action;
  initial?: WarehouseFormValues;
  nextRef?: string;
}) {
  const dict = useDict();
  const t = dict.warehouses;
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    action,
    {},
  );

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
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
        </div>
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox name="isDefault" value="on" defaultChecked={initial?.isDefault ?? false} />
          {t.fields.isDefault}
        </Label>
      </Section>

      <Section title={t.sections.address}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="addressLine1" label={t.fields.addressLine1}>
            <Input id="addressLine1" name="addressLine1" defaultValue={initial?.addressLine1 ?? ""} />
          </Field>
          <Field id="addressLine2" label={t.fields.addressLine2}>
            <Input id="addressLine2" name="addressLine2" defaultValue={initial?.addressLine2 ?? ""} />
          </Field>
          <Field id="city" label={t.fields.city}>
            <Input id="city" name="city" defaultValue={initial?.city ?? ""} />
          </Field>
          <Field id="state" label={t.fields.state}>
            <Input id="state" name="state" defaultValue={initial?.state ?? ""} />
          </Field>
          <Field id="country" label={t.fields.country}>
            <CountrySelect id="country" name="country" defaultValue={initial?.country ?? ""} />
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
          href={initial ? `/products/warehouses/${initial.id}` : "/products/warehouses"}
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
