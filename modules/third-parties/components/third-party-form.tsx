"use client";

import { useActionState, useState } from "react";
import { DuplicateWarning } from "@/components/ui/duplicate-warning";
import Link from "next/link";
import type { ThirdParty } from "@/lib/generated/prisma/client";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import {
  FormActions,
  FormError,
  FormGrid,
  FormSection,
  FormSpan,
} from "@/components/layout/form";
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
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>

      {/* Above the fields, not down by the Save button: it is the answer to the
          submit that just happened, and the person's eye is at the top of the
          form after a failed save. Its "Save anyway" button carries
          `confirmDuplicate` itself, so the ordinary Save below stays the safe
          one — pressing it again re-asks rather than forcing the create. */}
      {state.duplicates && (
        <DuplicateWarning
          matches={state.duplicates.map((d) => ({
            id: d.id,
            ref: d.code,
            label: d.name,
            status: d.status,
            matchedOn: d.matchedOn,
          }))}
          hrefFor={(id) => `/third-parties/${id}`}
          pending={pending}
        />
      )}

      <FormSection title={t.sections.identity}>
        <div className="space-y-3">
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
        </div>

        <FormGrid>
          {kind === "COMPANY" ? (
            <FormSpan>
              <Field id="name" label={t.fields.name} error={err("name")}>
                <Input id="name" name="name" defaultValue={initial?.name ?? ""} />
              </Field>
            </FormSpan>
          ) : (
            <>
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
            </>
          )}
          <Field id="displayName" label={t.fields.displayName}>
            <Input
              id="displayName"
              name="displayName"
              defaultValue={initial?.displayName ?? ""}
            />
          </Field>
          <Field id="currency" label={t.fields.currency}>
            <CurrencySelect
              id="currency"
              name="currency"
              allowEmpty
              defaultValue={initial?.currency ?? ""}
            />
          </Field>
          <Field
            id="paymentTermsDays"
            label={t.fields.paymentTermsDays}
            hint={t.fields.paymentTermsDaysHint}
            error={err("paymentTermsDays")}
          >
            <Input
              id="paymentTermsDays"
              name="paymentTermsDays"
              inputMode="numeric"
              defaultValue={initial?.paymentTermsDays?.toString() ?? ""}
            />
          </Field>
        </FormGrid>

        <div className="space-y-2">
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
        </div>
      </FormSection>

      <FormSection title={t.sections.contact}>
        <FormGrid>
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
        </FormGrid>
      </FormSection>

      <FormSection title={t.sections.address}>
        <FormGrid>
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
        </FormGrid>
      </FormSection>

      <FormSection title={t.sections.notes}>
        <FormGrid>
          <Field id="notePublic" label={t.fields.notePublic}>
            <Textarea id="notePublic" name="notePublic" defaultValue={initial?.notePublic ?? ""} />
          </Field>
          <Field id="notePrivate" label={t.fields.notePrivate}>
            <Textarea id="notePrivate" name="notePrivate" defaultValue={initial?.notePrivate ?? ""} />
          </Field>
        </FormGrid>
      </FormSection>

      <FormActions>
        <Link
          href={initial ? `/third-parties/${initial.id}` : "/third-parties"}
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

