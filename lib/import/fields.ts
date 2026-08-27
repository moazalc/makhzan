import type { Locale } from "@/lib/i18n/config";
import type { PermissionKey } from "@/lib/rbac/permissions";
import type { CellValue, EnumOption, Parsed } from "./coerce";
import { normalizeName, toBool, toCountry, toEnum, toNumber, toText } from "./coerce";
import type { MatchableField } from "./match";

// ---------------------------------------------------------------------------
// The field registry (spec §3, D41).
//
// One definition per importable field, read by three consumers that would
// otherwise drift apart:
//
//   template.ts   header, help, example, options, required
//   match.ts      header, aliases
//   plan.ts       parse, required
//
// Adding a field to an import is one entry here. Forgetting to add it to the
// template is not possible.
//
// WHY THE HEADERS ARE NOT THE FORM'S LABELS. It would be tempting to read them
// out of lib/i18n/dictionaries — they are nearly the same words. They are
// deliberately not: a template's header is a FILE FORMAT. Users keep the
// template, fill it in over weeks, and re-upload it. Wiring it to the product
// form's labels would mean a copy tweak in the UI silently changes the header
// everyone's saved file is matched against. The aliases below include the
// dictionary's current wording, so a header copied off the screen still
// matches; the template's own header simply does not move when the screen does.
// ---------------------------------------------------------------------------

export type Label = Record<Locale, string>;

export type FieldFormat = "text" | "number" | "money" | "boolean" | "enum";

export type ImportField = {
  /** Matches the key the resource's `toInput` expects. */
  key: string;
  header: Label;
  /** One line in the template's instructions sheet. */
  help: Label;
  /** Shown in the template's example row. */
  example?: string;
  required?: boolean;
  /** Everything this column has ever been called, both languages. */
  aliases: string[];
  parse: (raw: CellValue) => Parsed<unknown>;
  /** Fixed value set — drives the template's dropdown (D55). */
  options?: EnumOption[];
  format: FieldFormat;
  /**
   * An extra permission needed to MAP this column at all (D59). The quantity
   * column carries `stock:adjust`: someone without it can still import a
   * catalogue, the column is simply not offered to them.
   */
  permission?: PermissionKey;
};

export type ImportResource = {
  /** URL segment: /products/import, /api/import/<key>/template. */
  key: string;
  /** The resource's own `:create`. Enforced with `data:import`. */
  permission: PermissionKey;
  title: Label;
  fields: ImportField[];
};

// --- field constructors -----------------------------------------------------
//
// Thin, and thin on purpose: they exist so a registry entry reads as data
// rather than as five lines of plumbing repeated forty times.

type Common = {
  key: string;
  header: Label;
  help: Label;
  example?: string;
  required?: boolean;
  aliases?: string[];
  permission?: PermissionKey;
};

export function textField(field: Common): ImportField {
  return { ...field, aliases: field.aliases ?? [], format: "text", parse: toText };
}

export function numberField(field: Common & { money?: boolean }): ImportField {
  return {
    ...field,
    aliases: field.aliases ?? [],
    format: field.money ? "money" : "number",
    parse: toNumber,
  };
}

export function boolField(field: Common): ImportField {
  return { ...field, aliases: field.aliases ?? [], format: "boolean", parse: toBool };
}

export function countryField(field: Common): ImportField {
  return { ...field, aliases: field.aliases ?? [], format: "text", parse: toCountry };
}

export function enumField(field: Common & { options: EnumOption[] }): ImportField {
  return {
    ...field,
    aliases: field.aliases ?? [],
    format: "enum",
    parse: (raw) => toEnum(raw, field.options),
  };
}

// --- views ------------------------------------------------------------------

/** The fields a given viewer may map (D59). */
export function visibleFields(
  resource: ImportResource,
  can: (permission: PermissionKey) => boolean,
): ImportField[] {
  return resource.fields.filter((field) => !field.permission || can(field.permission));
}

/** The matcher's view of a field — headers and aliases, nothing else. */
export function matchable(fields: ImportField[]): MatchableField[] {
  return fields.map((field) => ({
    key: field.key,
    header: field.header,
    aliases: field.aliases,
  }));
}

/**
 * Every name any field answers to, for the header-row detector's alias bonus.
 * NORMALISED, because that is what `detectHeaderRow` looks up with.
 */
export function aliasIndex(fields: ImportField[]): Set<string> {
  const names = new Set<string>();
  for (const field of fields) {
    for (const name of [field.header.en, field.header.ar, ...field.aliases]) {
      names.add(normalizeName(name));
    }
  }
  return names;
}
