import "server-only";
import { MEASURE_CURRENCY } from "@/lib/measure";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { productInputSchema, type ProductInput } from "@/modules/products/schema";
import type { CellValue } from "./coerce";
import { normalizeName, toText } from "./coerce";
import type { ImportField, ImportResource } from "./fields";

// ---------------------------------------------------------------------------
// The plan (spec §7) — everything the review screen renders and everything the
// commit needs, built WITHOUT writing anything.
//
// Three whole-file passes do what a per-row check cannot:
//
//   1. duplicates INSIDE the file
//   2. collisions with what is already stored
//   3. the set of manufacturers and categories that would have to be created
//
// The last one is the one users thank you for. It is where a catalogue
// carrying both "Bosch" and "بوش" — the same brand typed two ways over six
// years — becomes visible before it becomes permanent.
// ---------------------------------------------------------------------------

export type RowError = { field: string; code: string };

export type PlannedRow =
  | {
      n: number;
      status: "ready";
      input: ProductInput;
      /** As written in the file; resolved to an id by the commit. */
      manufacturerName?: string;
      manufacturerId?: string;
      categoryNames: string[];
      /** Opening stock, as a decimal string. Absent when not mapped (D56). */
      quantity?: string;
      unitCost?: string;
    }
  | { n: number; status: "failed"; raw: CellValue[]; errors: RowError[] }
  | { n: number; status: "empty" };

export type ImportPlan = {
  rows: PlannedRow[];
  /** Original spellings, deduped, in first-seen order. */
  newManufacturers: string[];
  newCategories: string[];
  counts: { ready: number; failed: number; empty: number };
  /** Sum of every opening quantity, as a decimal string. */
  totalQuantity: string;
  /** Whether the review screen must ask for a warehouse (D57). */
  needsWarehouse: boolean;
};

/** The user's decisions from the review screen, folded back in (D49). */
export type Overrides = {
  /** Original spelling → an existing manufacturer's id. */
  manufacturers?: Record<string, string>;
  categories?: Record<string, string>;
};

export type PlanArgs = {
  resource: ImportResource;
  /** The header row, for the failed-rows download. */
  headers: CellValue[];
  /** Data rows only — the header is not among them. */
  rows: CellValue[][];
  /** One entry per column: the field key it feeds, or null to ignore it. */
  mapping: (string | null)[];
  overrides?: Overrides;
};

/** Categories arrive as one cell: "فلاتر, محرك" or "Filters; Engine". */
const CATEGORY_SEPARATORS = /[,;؛\n]/;

function isBlank(cell: CellValue): boolean {
  return cell === null || cell === undefined || String(cell).trim() === "";
}

function cellText(cell: CellValue): string | undefined {
  const parsed = toText(cell);
  return parsed.ok ? parsed.value : undefined;
}

/**
 * Read one row into the raw shape `productInputSchema` expects.
 *
 * Every value goes through the field's own parser first, so "١,٢٥٠.٠٠" is
 * "1250.00" by the time the schema sees it. The schema then decides whether
 * "1250.00" is acceptable — coercion says what the cell MEANS, validation says
 * whether we accept it, and keeping those separate is what stops the import
 * inventing a second definition of a valid product.
 */
function readRow(
  row: CellValue[],
  mapping: (string | null)[],
  fields: Map<string, ImportField>,
): { values: Record<string, unknown>; errors: RowError[] } {
  const values: Record<string, unknown> = {};
  const errors: RowError[] = [];

  mapping.forEach((key, column) => {
    if (!key) return;
    const field = fields.get(key);
    if (!field) return;

    const parsed = field.parse(row[column]);
    if (!parsed.ok) {
      errors.push({ field: key, code: parsed.code });
      return;
    }
    if (parsed.value !== undefined) values[key] = parsed.value;
    else if (field.required) errors.push({ field: key, code: "REQUIRED" });
  });

  return { values, errors };
}

/**
 * The product half of a row, as `productInputSchema` wants it: strings for
 * everything, since that is what a form submits and the schema is shared with
 * one.
 */
function toProductRaw(values: Record<string, unknown>) {
  const str = (key: string) => (values[key] === undefined ? "" : String(values[key]));
  const bool = (key: string, fallback: boolean) =>
    values[key] === undefined ? fallback : Boolean(values[key]);

  return {
    ref: str("ref"),
    label: str("label"),
    labelEn: str("labelEn"),
    description: str("description"),
    alternativeNumber: str("alternativeNumber"),
    oemNumber: str("oemNumber"),
    barcode: str("barcode"),
    // Absent means the product's default, never "off": a file with no
    // `forSale` column must not import a catalogue nobody can sell.
    forSale: bool("forSale", true),
    forPurchase: bool("forPurchase", false),
    nature: str("nature"),
    manufacturerId: "", // resolved by the commit, not by the schema
    country: str("country"),
    currency: str("currency") || MEASURE_CURRENCY,
    sellPrice: str("sellPrice"),
    retailPrice: str("retailPrice"),
    costPriceMain: str("costPriceMain"),
    bulkMarginPct: str("bulkMarginPct"),
    retailMarginPct: str("retailMarginPct"),
    priceLocked: bool("priceLocked", false),
    taxRate: str("taxRate"),
    unit: str("unit") || "PIECE",
    minStock: str("minStock"),
    maxStock: str("maxStock"),
    size: str("size"),
    sizeUnit: str("sizeUnit"),
    volume: str("volume"),
    volumeUnit: str("volumeUnit"),
    weight: str("weight"),
    weightUnit: str("weightUnit"),
    area: str("area"),
    areaUnit: str("areaUnit"),
    carName: str("carName"),
    position: str("position"),
    side: str("side"),
    boxType: str("boxType"),
    notePublic: str("notePublic"),
    notePrivate: str("notePrivate"),
    categoryIds: [] as string[],
  };
}

export async function planImport(args: PlanArgs): Promise<ImportPlan> {
  // Both keys, on a function that writes nothing (§10). Reading a whole
  // catalogue out of a file in order to create it is the act `data:import`
  // gates; the review screen is where somebody sees the result of it.
  await enforce("data:import");
  await enforce(args.resource.permission);

  const fields = new Map(args.resource.fields.map((field) => [field.key, field]));
  const overrides = args.overrides ?? {};

  // --- pass 1: per row ------------------------------------------------------

  type Draft = {
    n: number;
    raw: CellValue[];
    errors: RowError[];
    input?: ProductInput;
    manufacturerName?: string;
    categoryNames: string[];
    quantity?: string;
    unitCost?: string;
    ref?: string;
    barcode?: string;
    empty: boolean;
  };

  const drafts: Draft[] = args.rows.map((row, index) => {
    // +2: row 1 is the header, and spreadsheets count from 1.
    const n = index + 2;
    if (row.every(isBlank)) {
      return { n, raw: row, errors: [], categoryNames: [], empty: true };
    }

    const { values, errors } = readRow(row, args.mapping, fields);

    const quantity = values.quantity as string | undefined;
    if (quantity !== undefined && quantity.startsWith("-")) {
      errors.push({ field: "quantity", code: "NEGATIVE_QUANTITY" });
    }

    const categoryNames = String(values.categoryNames ?? "")
      .split(CATEGORY_SEPARATORS)
      .map((name) => name.trim())
      .filter(Boolean);

    const parsed = productInputSchema.safeParse(toProductRaw(values));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          field: issue.path[0]?.toString() ?? "_row",
          code: issue.message,
        });
      }
    }

    return {
      n,
      raw: row,
      errors,
      input: parsed.success ? parsed.data : undefined,
      manufacturerName: values.manufacturerName as string | undefined,
      categoryNames,
      quantity,
      unitCost: values.unitCost as string | undefined,
      ref: parsed.success ? parsed.data.ref : undefined,
      barcode: parsed.success ? parsed.data.barcode : undefined,
      empty: false,
    };
  });

  const live = drafts.filter((draft) => !draft.empty);

  // --- pass 2: duplicates inside the file -----------------------------------
  //
  // Both rows fail, deliberately. Keeping one would hide a file that is wrong,
  // and there is no principled way to say which of two identical codes is the
  // one the user meant.

  markInFileDuplicates(live, (draft) => draft.ref, "ref");
  markInFileDuplicates(live, (draft) => draft.barcode, "barcode");

  // --- pass 3: collisions with the database ---------------------------------

  const refs = unique(live.map((draft) => draft.ref));
  const barcodes = unique(live.map((draft) => draft.barcode));

  const [existingRefs, existingBarcodes] = await Promise.all([
    refs.length
      ? prisma.product.findMany({ where: { ref: { in: refs } }, select: { ref: true } })
      : [],
    barcodes.length
      ? prisma.product.findMany({
          where: { barcode: { in: barcodes } },
          select: { barcode: true },
        })
      : [],
  ]);

  const takenRefs = new Set(existingRefs.map((row) => row.ref));
  const takenBarcodes = new Set(existingBarcodes.map((row) => row.barcode));

  for (const draft of live) {
    if (draft.ref && takenRefs.has(draft.ref)) {
      draft.errors.push({ field: "ref", code: "DUPLICATE_REF" });
    }
    if (draft.barcode && takenBarcodes.has(draft.barcode)) {
      draft.errors.push({ field: "barcode", code: "DUPLICATE_BARCODE" });
    }
  }

  // --- pass 4: relations ----------------------------------------------------

  const manufacturerNames = unique(live.map((draft) => draft.manufacturerName));
  const categoryNames = unique(live.flatMap((draft) => draft.categoryNames));

  const [manufacturerIds, newManufacturers] = await resolveNames(
    manufacturerNames,
    overrides.manufacturers ?? {},
    async (keys) =>
      (await prisma.manufacturer.findMany({ select: { id: true, name: true } }))
        .filter((row) => keys.has(normalizeName(row.name)))
        .map((row) => ({ id: row.id, key: normalizeName(row.name) })),
  );

  const [, newCategories] = await resolveNames(
    categoryNames,
    overrides.categories ?? {},
    async (keys) =>
      (await prisma.productCategory.findMany({ select: { id: true, name: true } }))
        .filter((row) => keys.has(normalizeName(row.name)))
        .map((row) => ({ id: row.id, key: normalizeName(row.name) })),
  );

  // --- assemble -------------------------------------------------------------

  let total = new Prisma.Decimal(0);
  const rows: PlannedRow[] = drafts.map((draft) => {
    if (draft.empty) return { n: draft.n, status: "empty" };
    if (draft.errors.length > 0 || !draft.input) {
      return { n: draft.n, status: "failed", raw: draft.raw, errors: draft.errors };
    }
    if (draft.quantity) total = total.plus(draft.quantity);

    return {
      n: draft.n,
      status: "ready",
      input: draft.input,
      manufacturerName: draft.manufacturerName,
      manufacturerId: draft.manufacturerName
        ? manufacturerIds.get(normalizeName(draft.manufacturerName))
        : undefined,
      categoryNames: draft.categoryNames,
      quantity: draft.quantity,
      unitCost: draft.unitCost,
    };
  });

  const counts = {
    ready: rows.filter((row) => row.status === "ready").length,
    failed: rows.filter((row) => row.status === "failed").length,
    empty: rows.filter((row) => row.status === "empty").length,
  };

  return {
    rows,
    newManufacturers,
    newCategories,
    counts,
    totalQuantity: total.toString(),
    needsWarehouse: args.mapping.includes("quantity") && total.greaterThan(0),
  };
}

// --- helpers ----------------------------------------------------------------

function unique(values: (string | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => !!value))];
}

/**
 * Flag every row sharing a value with another row. Blank is not a value: a
 * blank `ref` means "generate one", and every row is entitled to that.
 */
function markInFileDuplicates<T extends { errors: RowError[] }>(
  drafts: T[],
  pick: (draft: T) => string | undefined,
  field: string,
): void {
  const seen = new Map<string, T[]>();
  for (const draft of drafts) {
    const value = pick(draft);
    if (!value) continue;
    const bucket = seen.get(value);
    if (bucket) bucket.push(draft);
    else seen.set(value, [draft]);
  }
  for (const bucket of seen.values()) {
    if (bucket.length < 2) continue;
    for (const draft of bucket) draft.errors.push({ field, code: "DUPLICATE_IN_FILE" });
  }
}

/**
 * Split a set of names into those that resolve to an existing record and those
 * that would have to be created.
 *
 * Matching is normalise-then-exact (D50): "بوش " and "بوش" are one brand,
 * "بوش" and "بوشر" are two. A near-match that a score would merge is left as a
 * new name instead — one extra line in the "will create" list, which the user
 * can fix in a click, versus a merge they cannot undo.
 */
async function resolveNames(
  names: string[],
  overrides: Record<string, string>,
  lookup: (keys: Set<string>) => Promise<{ id: string; key: string }[]>,
): Promise<[Map<string, string>, string[]]> {
  const ids = new Map<string, string>();
  if (names.length === 0) return [ids, []];

  const keys = new Set(names.map(normalizeName));
  for (const row of await lookup(keys)) ids.set(row.key, row.id);

  const created: string[] = [];
  for (const name of names) {
    // An override is the user saying "this spelling is that record", which
    // beats whatever the matcher concluded.
    const override = overrides[name];
    if (override) {
      ids.set(normalizeName(name), override);
      continue;
    }
    if (!ids.has(normalizeName(name))) created.push(name);
  }

  return [ids, created];
}
