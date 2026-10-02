"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDict } from "@/components/providers/i18n-provider";
import { DuplicateWarning } from "@/components/ui/duplicate-warning";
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
import { showsVehicleFields, type CatalogProfile } from "@/lib/catalog-profile";
import { CurrencySelect } from "@/components/ui/currency-select";
import { DEFAULT_CURRENCY } from "@/lib/currencies";
import { CountrySelect } from "@/components/ui/country-select";
import { CategoryMultiSelect } from "./category-multi-select";
import { PriceMarginFields } from "./price-margin-fields";
import {
  ProductPhotosField,
  toExistingPhotos,
  type PhotoDraft,
} from "./product-photos-field";
import { downscaleImage, makeThumbnail } from "@/lib/storage/downscale";
import { cn } from "@/lib/utils";
import { syncProductPhotosAction, type ProductFormState } from "../actions";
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
  existingPhotos = [],
  catalogProfile = "AUTOMOTIVE",
}: {
  action: Action;
  initial?: ProductFormValues;
  nextRef?: string;
  categories: CategoryOption[];
  manufacturers: ManufacturerOption[];
  /** Photos already stored against this product, on the edit form. */
  existingPhotos?: readonly {
    id: string;
    originalName: string;
    isPrimary: boolean;
  }[];
  /**
   * GENERAL hides Nature, Front/Rear and Right/Left. They still post as hidden
   * inputs carrying their stored values, so editing a product under the other
   * profile never blanks them.
   */
  catalogProfile?: CatalogProfile;
}) {
  const dict = useDict();
  const t = dict.products;
  const router = useRouter();
  const vehicle = showsVehicleFields(catalogProfile);

  // NOT `useActionState`. This form runs TWO server round trips in order — save
  // the product, then apply its photos to the id that comes back — and it
  // navigates itself once both are done. That sequencing needs the action's
  // result as a value, which `useActionState` deliberately does not give you;
  // it only pushes the result into state on its own schedule.
  const [state, setState] = useState<ProductFormState>({});
  const [pending, setPending] = useState(false);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);

  // WHAT THE SERVER ALREADY HAS. Every photo decision is a diff against this,
  // so it MUST be re-based after each save: a partial failure deliberately
  // keeps this form mounted so the user can retry, and a baseline still
  // describing the world before the save would make the next Save re-upload
  // every photo that already worked.
  const [baseline, setBaseline] = useState(() => toExistingPhotos(existingPhotos));
  const [photos, setPhotos] = useState<PhotoDraft[]>(baseline.photos);
  const [primaryKey, setPrimaryKey] = useState<string | null>(
    baseline.primaryKey,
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

  /**
   * Save the product, then its photos, then navigate.
   *
   * The order is the whole point: a new product has no id until the first call
   * returns one, so the photos cannot be posted with the form. Navigation waits
   * for the photos so that the product page never renders in the half-second
   * where the product exists and its pictures do not.
   *
   * A photo failure does NOT undo the save. By that point the product is
   * stored and the user has been told nothing yet, so the honest outcome is to
   * land them on the product with a note about which photos to retry.
   */
  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    // `new FormData(form)` does NOT include the submit button that triggered
    // it — only a native submit does that. The duplicate warning's "Save
    // anyway" is exactly such a button (it carries `confirmDuplicate=1` as its
    // own name/value), so without this the override would post identically to
    // the first attempt and the warning would come back forever.
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) {
      data.set(submitter.name, submitter.value);
    }

    setPending(true);
    setPhotoNotice(null);
    try {
      const result = await action({}, data);
      const productId = result.createdId ?? result.savedId;
      if (!productId) {
        // Validation failed, or the action redirected on its own.
        setState(result);
        setPending(false);
        return;
      }

      const notice = await applyPhotos(productId);
      if (notice) {
        // Shown on the page we are about to leave for one beat is no use, so
        // hold the navigation until the user has acknowledged nothing — the
        // note travels no further than this form, which is where the retry is.
        setPhotoNotice(notice);
        setPending(false);
        return;
      }

      router.push(`/products/${productId}`);
      router.refresh();
    } catch (error) {
      setState({ errors: { _form: ["UNKNOWN"] } });
      setPending(false);
      throw error;
    }
  }

  /** Post the queued photo changes. Returns a message when something failed. */
  async function applyPhotos(productId: string): Promise<string | null> {
    const removed = baseline.photos.filter(
      (before) => !photos.some((photo) => photo.key === before.key),
    );
    const added = photos.filter((photo) => photo.kind === "new");
    const primaryChanged = primaryKey !== baseline.primaryKey;
    if (removed.length === 0 && added.length === 0 && !primaryChanged) {
      return null;
    }

    const data = new FormData();
    data.set("productId", productId);
    for (const photo of removed) {
      if (photo.kind === "existing") data.append("remove", photo.id);
    }

    // Shrink and thumbnail here rather than at pick time: a user who adds six
    // photos and then removes three should not have paid to re-encode the
    // three they discarded.
    for (const [index, photo] of added.entries()) {
      if (photo.kind !== "new") continue;
      const smaller = await downscaleImage(photo.file);
      const source = smaller ?? photo.file;
      data.set(`file-${index}`, source, source.name);
      const thumb = await makeThumbnail(source);
      if (thumb) data.set(`thumb-${index}`, thumb, thumb.name);
    }

    if (primaryKey) {
      const chosen = photos.find((photo) => photo.key === primaryKey);
      if (chosen?.kind === "existing") {
        data.set("primary", `existing:${chosen.id}`);
      } else if (chosen) {
        const position = added.findIndex((photo) => photo.key === primaryKey);
        if (position >= 0) data.set("primary", `new:${position}`);
      }
    }

    const result = await syncProductPhotosAction(data);
    if (result.error === "FORBIDDEN") return t.photos.forbidden;

    // Re-base on what the server now holds. Each draft it stored becomes an
    // ordinary stored photo, keeping its key so the main-photo choice and the
    // on-screen order survive; anything that failed stays a draft and is all
    // that a second Save will send.
    const storedIds = new Map(
      (result.uploaded ?? []).map((entry) => [entry.index, entry.id]),
    );
    const settled = photos.map((photo) => {
      if (photo.kind !== "new") return photo;
      const position = added.indexOf(photo);
      const id = storedIds.get(position);
      if (id === undefined) return photo;
      URL.revokeObjectURL(photo.preview);
      return {
        key: photo.key,
        kind: "existing" as const,
        id,
        name: photo.file.name,
      };
    });

    setPhotos(settled);
    setBaseline({
      // Exactly the photos the server has: every draft that failed is absent,
      // which is what makes the retry a retry.
      photos: settled.filter((photo) => photo.kind === "existing"),
      // The main photo only counts as applied if the photo it names actually
      // made it. If it did not, the old baseline stands and the next Save tries
      // again.
      primaryKey: settled.some(
        (photo) => photo.key === primaryKey && photo.kind === "existing",
      )
        ? primaryKey
        : baseline.primaryKey,
    });

    if (result.failed && result.failed.length > 0) {
      return t.photos.failed
        .replace("{count}", String(result.failed.length))
        .replace("{names}", result.failed.map((entry) => entry.name).join("، "));
    }
    return null;
  }

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <FormError>{formError}</FormError>

      {state.duplicates && (
        <DuplicateWarning
          matches={state.duplicates.map((d) => ({
            id: d.id,
            ref: d.ref,
            label: d.label,
            status: d.status,
            matchedOn: d.matchedOn,
          }))}
          hrefFor={(id) => `/products/${id}`}
          pending={pending}
        />
      )}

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

        {/* Photos belong to Identification, not to a section of their own: for
            a parts catalogue the picture of the part IS how it is identified,
            and it is what the list column shows beside the reference. */}
        <div className="space-y-2">
          <Label>{t.photos.label}</Label>
          <ProductPhotosField
            photos={photos}
            onPhotosChange={setPhotos}
            primaryKey={primaryKey}
            onPrimaryChange={setPrimaryKey}
            disabled={pending}
          />
        </div>
      </FormSection>

      {/* Classification */}
      <FormSection title={t.sections.classification}>
        <FormGrid>
          {vehicle ? (
            <Field id="nature" label={t.fields.nature}>
              <Select id="nature" name="nature" defaultValue={initial?.nature ?? ""}>
                <option value="">{t.none}</option>
                {PRODUCT_NATURES.map((v) => (
                  <option key={v} value={v}>{label(t.nature as Record<string, string>, v)}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <input type="hidden" name="nature" value={initial?.nature ?? ""} />
          )}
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

      {/* Vehicle — "Compatibility & storage" under the GENERAL profile */}
      <FormSection title={t.sections.vehicle}>
        <Field id="carName" label={t.fields.carName}>
          <Input id="carName" name="carName" defaultValue={initial?.carName ?? ""} />
        </Field>
        <FormGrid columns={vehicle ? 3 : 2}>
          {vehicle ? (
            <>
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
            </>
          ) : (
            <>
              <input type="hidden" name="position" value={initial?.position ?? ""} />
              <input type="hidden" name="side" value={initial?.side ?? ""} />
            </>
          )}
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

      {/* The product is already saved when this shows. It reports what did not
          make it, so the user can retry those photos rather than wonder. */}
      {photoNotice && (
        <p className="text-sm font-medium text-destructive">{photoNotice}</p>
      )}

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
