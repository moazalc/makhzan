"use client";

import { useActionState } from "react";
import type { Organization } from "@/lib/generated/prisma/client";
import { useInitial } from "@/lib/use-initial";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { FormError } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { CountrySelect } from "@/components/ui/country-select";
import type { OrganizationFormState } from "../actions";

type Action = (
  state: OrganizationFormState,
  formData: FormData,
) => Promise<OrganizationFormState>;

export function OrganizationForm({
  action,
  initial: initialProp,
  canManage,
}: {
  action: Action;
  initial: Organization | null;
  canManage: boolean;
}) {
  // Uploading a logo on this same page revalidates it and pushes a fresh
  // organization into this mounted, uncontrolled form. Seed once.
  const initial = useInitial(initialProp);
  const dict = useDict();
  const t = dict.organization;
  const [state, formAction, pending] = useActionState<
    OrganizationFormState,
    FormData
  >(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>
      {state.ok && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm text-success">
          {t.saved}
        </p>
      )}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.identity}</legend>
        <Field id="name" label={t.fields.name} error={err("name")}>
          <Input id="name" name="name" defaultValue={initial?.name ?? ""} disabled={!canManage} required />
        </Field>
        {/* The Arabic name. Optional: a company trading under one name in both
            scripts leaves it empty and Arabic pages fall back to `name`. */}
        <Field id="nameAr" label={t.fields.nameAr} hint={t.hints.nameAr}>
          <Input
            id="nameAr"
            name="nameAr"
            dir="rtl"
            defaultValue={initial?.nameAr ?? ""}
            disabled={!canManage}
          />
        </Field>
        <Field id="legalName" label={t.fields.legalName}>
          <Input id="legalName" name="legalName" defaultValue={initial?.legalName ?? ""} disabled={!canManage} />
        </Field>
        <Field id="taxId" label={t.fields.taxId}>
          <Input id="taxId" name="taxId" defaultValue={initial?.taxId ?? ""} disabled={!canManage} />
        </Field>
        {/* The base currency moved out of the company profile in Phase 3.5. It
            is not identity — it is the denomination every frozen `*Base` figure
            in history was computed in, so it is not something a profile form
            should let anyone re-pick. See /settings/exchange-rates. */}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.contact}</legend>
        <Field id="email" label={t.fields.email} error={err("email")}>
          <Input id="email" name="email" type="email" defaultValue={initial?.email ?? ""} disabled={!canManage} />
        </Field>
        <Field id="phone" label={t.fields.phone}>
          <Input id="phone" name="phone" defaultValue={initial?.phone ?? ""} disabled={!canManage} />
        </Field>
        <Field id="website" label={t.fields.website} error={err("website")} className="sm:col-span-2">
          <Input id="website" name="website" defaultValue={initial?.website ?? ""} disabled={!canManage} />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.address}</legend>
        <Field id="addressLine1" label={t.fields.addressLine1} className="sm:col-span-2">
          <Input id="addressLine1" name="addressLine1" defaultValue={initial?.addressLine1 ?? ""} disabled={!canManage} />
        </Field>
        <Field id="addressLine2" label={t.fields.addressLine2} className="sm:col-span-2">
          <Input id="addressLine2" name="addressLine2" defaultValue={initial?.addressLine2 ?? ""} disabled={!canManage} />
        </Field>
        <Field id="city" label={t.fields.city}>
          <Input id="city" name="city" defaultValue={initial?.city ?? ""} disabled={!canManage} />
        </Field>
        <Field id="state" label={t.fields.state}>
          <Input id="state" name="state" defaultValue={initial?.state ?? ""} disabled={!canManage} />
        </Field>
        <Field id="postalCode" label={t.fields.postalCode}>
          <Input id="postalCode" name="postalCode" defaultValue={initial?.postalCode ?? ""} disabled={!canManage} />
        </Field>
        <Field id="country" label={t.fields.country}>
          <CountrySelect id="country" name="country" defaultValue={initial?.country ?? ""} disabled={!canManage} />
        </Field>
      </fieldset>

      {canManage && (
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
      )}
    </form>
  );
}

