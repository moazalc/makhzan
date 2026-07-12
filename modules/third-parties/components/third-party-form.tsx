"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import type { ThirdParty } from "@/lib/generated/prisma/client";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { CurrencySelect } from "@/components/ui/currency-select";
import { CountrySelect } from "@/components/ui/country-select";
import { cn } from "@/lib/utils";
import type { ThirdPartyFormState } from "../actions";

type Action = (
  state: ThirdPartyFormState,
  formData: FormData,
) => Promise<ThirdPartyFormState>;

export function ThirdPartyForm({
  action,
  initial,
}: {
  action: Action;
  initial?: ThirdParty;
}) {
  const dict = useDict();
  const t = dict.thirdParties;
  const [state, formAction, pending] = useActionState<ThirdPartyFormState, FormData>(
    action,
    {},
  );
  const [kind, setKind] = useState<"COMPANY" | "INDIVIDUAL">(
    initial?.kind ?? "COMPANY",
  );

  // Map an error CODE to a localized message (falls back to the raw code).
  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  const formError = err("_form");

  return (
    <form action={formAction} className="max-w-2xl space-y-8">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <section className="space-y-3">
        <Label>{t.fields.kind}</Label>
        <RadioGroup
          name="kind"
          value={kind}
          onValueChange={(value) => setKind(value as "COMPANY" | "INDIVIDUAL")}
          className="flex gap-6"
        >
          <Label className="flex items-center gap-2 font-normal">
            <RadioGroupItem value="COMPANY" />
            {t.kind.company}
          </Label>
          <Label className="flex items-center gap-2 font-normal">
            <RadioGroupItem value="INDIVIDUAL" />
            {t.kind.individual}
          </Label>
        </RadioGroup>
      </section>

      {kind === "COMPANY" ? (
        <Field id="name" label={t.fields.name} error={err("name")}>
          <Input id="name" name="name" defaultValue={initial?.name ?? ""} />
        </Field>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="firstName" label={t.fields.firstName} error={err("firstName")}>
            <Input
              id="firstName"
              name="firstName"
              defaultValue={initial?.firstName ?? ""}
            />
          </Field>
          <Field id="lastName" label={t.fields.lastName} error={err("lastName")}>
            <Input
              id="lastName"
              name="lastName"
              defaultValue={initial?.lastName ?? ""}
            />
          </Field>
        </div>
      )}

      <Field id="displayName" label={t.fields.displayName}>
        <Input
          id="displayName"
          name="displayName"
          defaultValue={initial?.displayName ?? ""}
        />
      </Field>

      <section className="space-y-2">
        <Label>{t.fields.roles}</Label>
        <div className="flex gap-6">
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox
              name="isCustomer"
              value="on"
              defaultChecked={initial?.isCustomer ?? false}
            />
            {t.role.customer}
          </Label>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox
              name="isVendor"
              value="on"
              defaultChecked={initial?.isVendor ?? false}
            />
            {t.role.vendor}
          </Label>
        </div>
        {err("roles") && <p className="text-sm text-destructive">{err("roles")}</p>}
      </section>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.contact}</legend>
        <Field id="email" label={t.fields.email} error={err("email")}>
          <Input id="email" name="email" type="email" defaultValue={initial?.email ?? ""} />
        </Field>
        <Field id="phone" label={t.fields.phone}>
          <Input id="phone" name="phone" defaultValue={initial?.phone ?? ""} />
        </Field>
        <Field id="mobile" label={t.fields.mobile}>
          <Input id="mobile" name="mobile" defaultValue={initial?.mobile ?? ""} />
        </Field>
        <Field id="website" label={t.fields.website} error={err("website")}>
          <Input id="website" name="website" defaultValue={initial?.website ?? ""} />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-medium">{t.sections.address}</legend>
        <Field id="addressLine1" label={t.fields.addressLine1} className="sm:col-span-2">
          <Input id="addressLine1" name="addressLine1" defaultValue={initial?.addressLine1 ?? ""} />
        </Field>
        <Field id="addressLine2" label={t.fields.addressLine2} className="sm:col-span-2">
          <Input id="addressLine2" name="addressLine2" defaultValue={initial?.addressLine2 ?? ""} />
        </Field>
        <Field id="city" label={t.fields.city}>
          <Input id="city" name="city" defaultValue={initial?.city ?? ""} />
        </Field>
        <Field id="state" label={t.fields.state}>
          <Input id="state" name="state" defaultValue={initial?.state ?? ""} />
        </Field>
        <Field id="postalCode" label={t.fields.postalCode}>
          <Input id="postalCode" name="postalCode" defaultValue={initial?.postalCode ?? ""} />
        </Field>
        <Field id="country" label={t.fields.country}>
          <CountrySelect id="country" name="country" defaultValue={initial?.country ?? ""} />
        </Field>
      </fieldset>

      <Field id="currency" label={t.fields.currency}>
        <CurrencySelect id="currency" name="currency" allowEmpty defaultValue={initial?.currency ?? ""} />
      </Field>

      <Field id="notePublic" label={t.fields.notePublic}>
        <Textarea id="notePublic" name="notePublic" defaultValue={initial?.notePublic ?? ""} />
      </Field>
      <Field id="notePrivate" label={t.fields.notePrivate}>
        <Textarea id="notePrivate" name="notePrivate" defaultValue={initial?.notePrivate ?? ""} />
      </Field>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
        <Link
          href={initial ? `/third-parties/${initial.id}` : "/third-parties"}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  error,
  className,
  children,
}: {
  id?: string;
  label: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
