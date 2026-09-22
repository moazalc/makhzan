"use client";

import { useActionState, useState, useTransition } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { ErrorBanner } from "@/components/ui/error-banner";
import { CountrySelect } from "@/components/ui/country-select";
import { fill } from "@/components/dashboard/format";
import {
  deleteCategoryAction,
  deleteManufacturerAction,
  mergeCategoryAction,
  mergeManufacturerAction,
  saveCategoryAction,
  saveManufacturerAction,
  type CatalogFormState,
} from "../actions";
import { CategoryParentSelect, type CategoryParentOption } from "./category-parent-select";

// ---------------------------------------------------------------------------
// Add, edit, delete and merge — for categories and manufacturers alike
// (2026-09-22 redesign). These replaced an always-open "Add" form at the top of
// each page and a bare trash icon whose confirmation said only the name: it did
// not say that deleting strips the category (or the make) off every product
// that has it, and there was no way to rename at all short of that.
// ---------------------------------------------------------------------------

type Mode = { kind: "new" } | { kind: "edit" };

/** The dialog closes itself when the save succeeds; an error keeps it open. */
function useSave(
  action: (state: CatalogFormState, formData: FormData) => Promise<CatalogFormState>,
  close: () => void,
) {
  return useActionState<CatalogFormState, FormData>(async (prev, formData) => {
    const result = await action(prev, formData);
    if (result.ok) close();
    return result;
  }, {});
}

function useCatalogError(state: CatalogFormState) {
  const errors = useDict().products.catalog.errors as Record<string, string>;
  return state.error ? (errors[state.error] ?? state.error) : null;
}

// --- Categories ------------------------------------------------------------------

export type CategoryValue = {
  id: string;
  name: string;
  nameEn: string | null;
  parentId: string | null;
};

export function CategoryDialog({
  mode,
  category,
  parents,
}: {
  mode: Mode;
  category?: CategoryValue;
  /** Every category the parent may be — the caller leaves out this one and its descendants. */
  parents: CategoryParentOption[];
}) {
  const dict = useDict();
  const t = dict.products.categories;
  const c = dict.products.catalog;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useSave(saveCategoryAction, () => setOpen(false));
  const error = useCatalogError(state);
  const editing = mode.kind === "edit";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {editing ? (
        <DialogTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={c.edit} />}>
          <Pencil className="size-4" />
        </DialogTrigger>
      ) : (
        <DialogTrigger render={<Button size="sm" />}>
          <Plus />
          {t.add}
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? category!.name : t.newHeading}</DialogTitle>
        </DialogHeader>
        {/* Keyed by open so a reopened dialog starts from the record, not
            from what was typed and abandoned last time. */}
        <form key={String(open)} action={formAction} className="space-y-4">
          {editing && <input type="hidden" name="id" value={category!.id} />}
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <Field id="cat-name" label={t.name}>
            <Input id="cat-name" name="name" dir="rtl" required defaultValue={category?.name ?? ""} />
          </Field>
          <Field id="cat-nameEn" label={t.nameEn}>
            <Input id="cat-nameEn" name="nameEn" dir="ltr" defaultValue={category?.nameEn ?? ""} />
          </Field>
          <Field id="cat-parent" label={t.parent}>
            <CategoryParentSelect
              id="cat-parent"
              name="parentId"
              options={parents}
              defaultValue={category?.parentId ?? ""}
            />
          </Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>{c.cancel}</DialogClose>
            <Button type="submit" disabled={pending}>
              {editing ? c.save : t.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Manufacturers ---------------------------------------------------------------

export type ManufacturerValue = {
  id: string;
  name: string;
  nameEn: string | null;
  country: string | null;
  note: string | null;
};

export function ManufacturerDialog({
  mode,
  manufacturer,
}: {
  mode: Mode;
  manufacturer?: ManufacturerValue;
}) {
  const dict = useDict();
  const t = dict.products.manufacturers;
  const c = dict.products.catalog;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useSave(saveManufacturerAction, () => setOpen(false));
  const error = useCatalogError(state);
  const editing = mode.kind === "edit";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {editing ? (
        <DialogTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={c.edit} />}>
          <Pencil className="size-4" />
        </DialogTrigger>
      ) : (
        <DialogTrigger render={<Button size="sm" />}>
          <Plus />
          {t.add}
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? manufacturer!.name : t.newHeading}</DialogTitle>
        </DialogHeader>
        <form key={String(open)} action={formAction} className="space-y-4">
          {editing && <input type="hidden" name="id" value={manufacturer!.id} />}
          {error && <ErrorBanner>{error}</ErrorBanner>}
          <Field id="mfr-name" label={t.name}>
            <Input id="mfr-name" name="name" required defaultValue={manufacturer?.name ?? ""} />
          </Field>
          <Field id="mfr-nameEn" label={t.nameEn}>
            <Input id="mfr-nameEn" name="nameEn" dir="ltr" defaultValue={manufacturer?.nameEn ?? ""} />
          </Field>
          <Field id="mfr-country" label={t.country}>
            <CountrySelect id="mfr-country" name="country" defaultValue={manufacturer?.country ?? ""} />
          </Field>
          <Field id="mfr-note" label={t.note}>
            <Input id="mfr-note" name="note" defaultValue={manufacturer?.note ?? ""} />
          </Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>{c.cancel}</DialogClose>
            <Button type="submit" disabled={pending}>
              {editing ? c.save : t.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Delete, or merge ------------------------------------------------------------

/**
 * Says what a delete will do before it does it, and offers the thing that is
 * usually meant instead: folding a duplicate into the one that stays.
 */
export function DeleteOrMergeDialog({
  kind,
  id,
  name,
  products,
  subCategories = 0,
  mergeOptions,
}: {
  kind: "category" | "manufacturer";
  id: string;
  name: string;
  /** How many products carry it — what a delete strips. */
  products: number;
  /** Sub-categories — what a delete moves to the top level. */
  subCategories?: number;
  /** Where it may be merged into; the caller leaves out itself (and, for a category, its descendants). */
  mergeOptions: { id: string; label: string }[];
}) {
  const c = useDict().products.catalog;
  const errors = c.errors as Record<string, string>;
  const [open, setOpen] = useState(false);
  const [into, setInto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const count = (n: number) => String(n);

  const impact = [
    products > 0 &&
      fill(kind === "category" ? c.impactCategory : c.impactManufacturer, { n: count(products) }),
    subCategories > 0 && fill(c.impactChildren, { n: count(subCategories) }),
  ].filter((line): line is string => Boolean(line));

  const merge = () =>
    startTransition(async () => {
      const result = await (kind === "category" ? mergeCategoryAction : mergeManufacturerAction)(
        id,
        into,
      );
      if (result.error) setError(errors[result.error] ?? result.error);
      else setOpen(false);
    });
  const remove = () =>
    startTransition(() => (kind === "category" ? deleteCategoryAction(id) : deleteManufacturerAction(id)));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(null);
        setInto("");
      }}
    >
      <DialogTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={c.delete} />}>
        <Trash2 className="size-4" />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{fill(c.deleteTitle, { name })}</DialogTitle>
          <DialogDescription>{impact.length === 0 ? c.noImpact : impact.join(" ")}</DialogDescription>
        </DialogHeader>

        {error && <ErrorBanner>{error}</ErrorBanner>}

        {/* Offered only when there is something to carry over. */}
        {(products > 0 || subCategories > 0) && mergeOptions.length > 0 && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-medium">{c.mergeInto}</p>
            <p className="text-sm text-muted-foreground">{c.mergeHint}</p>
            <div className="flex gap-2">
              <Select value={into} onChange={(e) => setInto(e.target.value)} className="min-w-0 flex-1">
                <option value="">{c.choose}</option>
                {mergeOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <Button type="button" onClick={merge} disabled={!into || pending}>
                {c.merge}
              </Button>
            </div>
          </div>
        )}

        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>{c.cancel}</DialogClose>
          <Button type="button" variant="destructive" onClick={remove} disabled={pending}>
            {products > 0 || subCategories > 0 ? c.deleteAnyway : c.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
