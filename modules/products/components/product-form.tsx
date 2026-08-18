"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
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
import { CurrencySelect } from "@/components/ui/currency-select";
import { DEFAULT_CURRENCY } from "@/lib/currencies";
import { CountrySelect } from "@/components/ui/country-select";
import { CategoryMultiSelect } from "./category-multi-select";
import { PriceMarginFields } from "./price-margin-fields";
import { cn } from "@/lib/utils";
import type { ProductFormState } from "../actions";
import type { ProductFormValues } from "../serialize";
import {
  PRODUCT_UNITS,
  PRODUCT_NATURES,
  LENGTH_UNITS,
  VOLUME_UNITS,
  WEIGHT_UNITS,
  AREA_UNITS,
  MOUNT_POSITIONS,
  MOUNT_SIDES,
  BOX_TYPES,
} from "../schema";

type Action = (
  state: ProductFormState,
  formData: FormData,
) => Promise<ProductFormState>;

export type CategoryOption = { id: string; name: string; nameEn: string | null; depth: number };
export type ManufacturerOption = { id: string; name: string };

export function ProductForm({
  action,
  initial,
  nextRef,
  categories,
  manufacturers,
}: {
  action: Action;
  initial?: ProductFormValues;
  nextRef?: string;
  categories: CategoryOption[];
  manufacturers: ManufacturerOption[];
}) {
  const dict = useDict();
  const t = dict.products;
  const [state, formAction, pending] = useActionState<ProductFormState, FormData>(
    action,
    {},
  );

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  // Localized option label with graceful fallback to the raw enum value.
  const label = (map: Record<string, string>, v: string) => map[v] ?? v;
  const units = t.units as Record<string, string>;

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{formError}</FormError>

      {/* Identification */}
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
          <Field id="label" label={t.fields.label} error={err("label")}>
            <Input id="label" name="label" dir="rtl" defaultValue={initial?.label ?? ""} />
          </Field>
          <Field id="labelEn" label={t.fields.labelEn}>
            <Input id="labelEn" name="labelEn" dir="ltr" defaultValue={initial?.labelEn ?? ""} />
          </Field>
          <Field id="alternativeNumber" label={t.fields.alternativeNumber}>
            <Input
              id="alternativeNumber"
              name="alternativeNumber"
              className="font-mono"
              defaultValue={initial?.alternativeNumber ?? ""}
            />
          </Field>
          <Field id="oemNumber" label={t.fields.oemNumber}>
            <Input id="oemNumber" name="oemNumber" className="font-mono" defaultValue={initial?.oemNumber ?? ""} />
          </Field>
          <Field id="barcode" label={t.fields.barcode}>
            <Input id="barcode" name="barcode" className="font-mono" defaultValue={initial?.barcode ?? ""} />
          </Field>
        </FormGrid>
        <Field id="description" label={t.fields.description}>
          <Textarea id="description" name="description" defaultValue={initial?.description ?? ""} />
        </Field>
        <div className="flex gap-6">
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox name="forSale" value="on" defaultChecked={initial?.forSale ?? true} />
            {t.fields.forSale}
          </Label>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox name="forPurchase" value="on" defaultChecked={initial?.forPurchase ?? false} />
            {t.fields.forPurchase}
          </Label>
        </div>
      </FormSection>

      {/* Classification */}
      <FormSection title={t.sections.classification}>
        <FormGrid>
          <Field id="nature" label={t.fields.nature}>
            <Select id="nature" name="nature" defaultValue={initial?.nature ?? ""}>
              <option value="">{t.none}</option>
              {PRODUCT_NATURES.map((v) => (
                <option key={v} value={v}>{label(t.nature as Record<string, string>, v)}</option>
              ))}
            </Select>
          </Field>
          <Field id="manufacturerId" label={t.fields.manufacturer}>
            <Select id="manufacturerId" name="manufacturerId" defaultValue={initial?.manufacturerId ?? ""}>
              <option value="">{t.none}</option>
              {manufacturers.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
          </Field>
          <Field id="country" label={t.fields.country}>
            <CountrySelect id="country" name="country" defaultValue={initial?.country ?? ""} />
          </Field>
        </FormGrid>

        <div className="space-y-2">
          <Label>{t.fields.categories}</Label>
          {categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.categories.empty}</p>
          ) : (
            <CategoryMultiSelect
              name="categoryIds"
              categories={categories}
              defaultValue={initial?.categoryIds ?? []}
            />
          )}
        </div>
      </FormSection>

      {/* Pricing */}
      <FormSection title={t.sections.pricing}>
        <FormGrid columns={3}>
          <Field id="currency" label={t.fields.currency} hint={t.currencyHint}>
            <CurrencySelect id="currency" name="currency" defaultValue={initial?.currency ?? DEFAULT_CURRENCY} />
          </Field>
          {/* Cost, both prices and both margins move together — see the
              component. Grouped rather than listed as six independent fields
              because they are not independent: five of them are views of the
              same decision. */}
          <PriceMarginFields
            errors={err}
            initial={{
              costPriceBase: initial?.costPriceBase ?? "",
              sellPrice: initial?.sellPrice ?? "",
              retailPrice: initial?.retailPrice ?? "",
              bulkMarginPct: initial?.bulkMarginPct ?? "",
              retailMarginPct: initial?.retailMarginPct ?? "",
              priceLocked: initial?.priceLocked ?? false,
            }}
          />
          <Field id="unit" label={t.fields.unit}>
            <Select id="unit" name="unit" defaultValue={initial?.unit ?? "PIECE"}>
              {PRODUCT_UNITS.map((v) => (
                <option key={v} value={v}>{label(t.unit as Record<string, string>, v)}</option>
              ))}
            </Select>
          </Field>
          <NumberField id="taxRate" label={t.fields.taxRate} error={err("taxRate")} value={initial?.taxRate} />
        </FormGrid>
      </FormSection>

      {/* Stock thresholds */}
      <FormSection title={t.sections.stock}>
        <FormGrid>
          <NumberField id="minStock" label={t.fields.minStock} error={err("minStock")} value={initial?.minStock} />
          <NumberField id="maxStock" label={t.fields.maxStock} error={err("maxStock")} value={initial?.maxStock} />
        </FormGrid>
      </FormSection>

      {/* Measurements */}
      <FormSection title={t.sections.measurements}>
        <FormGrid>
          <MeasureField
            label={t.fields.size} valueName="size" unitName="sizeUnit" units={LENGTH_UNITS}
            unitLabels={units} value={initial?.size} unitValue={initial?.sizeUnit} error={err("size")}
          />
          <MeasureField
            label={t.fields.volume} valueName="volume" unitName="volumeUnit" units={VOLUME_UNITS}
            unitLabels={units} value={initial?.volume} unitValue={initial?.volumeUnit} error={err("volume")}
          />
          <MeasureField
            label={t.fields.weight} valueName="weight" unitName="weightUnit" units={WEIGHT_UNITS}
            unitLabels={units} value={initial?.weight} unitValue={initial?.weightUnit} error={err("weight")}
          />
          <MeasureField
            label={t.fields.area} valueName="area" unitName="areaUnit" units={AREA_UNITS}
            unitLabels={units} value={initial?.area} unitValue={initial?.areaUnit} error={err("area")}
          />
        </FormGrid>
      </FormSection>

      {/* Vehicle */}
      <FormSection title={t.sections.vehicle}>
        <Field id="carName" label={t.fields.carName}>
          <Input id="carName" name="carName" defaultValue={initial?.carName ?? ""} />
        </Field>
        <FormGrid columns={3}>
          <Field id="position" label={t.fields.position}>
            <Select id="position" name="position" defaultValue={initial?.position ?? ""}>
              <option value="">{t.none}</option>
              {MOUNT_POSITIONS.map((v) => (
                <option key={v} value={v}>{label(t.position as Record<string, string>, v)}</option>
              ))}
            </Select>
          </Field>
          <Field id="side" label={t.fields.side}>
            <Select id="side" name="side" defaultValue={initial?.side ?? ""}>
              <option value="">{t.none}</option>
              {MOUNT_SIDES.map((v) => (
                <option key={v} value={v}>{label(t.side as Record<string, string>, v)}</option>
              ))}
            </Select>
          </Field>
          <Field id="boxType" label={t.fields.boxType}>
            <Select id="boxType" name="boxType" defaultValue={initial?.boxType ?? ""}>
              <option value="">{t.none}</option>
              {BOX_TYPES.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </Select>
          </Field>
        </FormGrid>
      </FormSection>

      {/* Notes */}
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
          href={initial ? `/products/${initial.id}` : "/products"}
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

function NumberField({
  id,
  label,
  error,
  hint,
  value,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  value?: string;
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <Input
        id={id}
        name={id}
        type="text"
        inputMode="decimal"
        className="text-end tabular-nums"
        defaultValue={value ?? ""}
      />
    </Field>
  );
}

function MeasureField({
  label,
  valueName,
  unitName,
  units,
  unitLabels,
  value,
  unitValue,
  error,
}: {
  label: string;
  valueName: string;
  unitName: string;
  units: readonly string[];
  unitLabels: Record<string, string>;
  value?: string;
  unitValue?: string;
  error?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={valueName}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={valueName}
          name={valueName}
          type="text"
          inputMode="decimal"
          className="text-end tabular-nums"
          defaultValue={value ?? ""}
        />
        <Select name={unitName} defaultValue={unitValue ?? ""} className="w-28">
          <option value="">—</option>
          {units.map((v) => (
            <option key={v} value={v}>{unitLabels[v] ?? v}</option>
          ))}
        </Select>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
