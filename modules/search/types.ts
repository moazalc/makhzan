// Shapes shared by the global search service and the command palette that
// renders it. Client-safe: no server-only imports, because the palette's hooks
// import the types.

/**
 * The kinds of record the palette can return. The value doubles as the
 * dictionary key for the section heading (`dict.palette.sections[type]`), so
 * adding an entity to the registry is a compile error until it is named in both
 * locales.
 */
export const HIT_TYPES = [
  "product",
  "thirdParty",
  "invoice",
  "order",
  "account",
  "warehouse",
  "employee",
  "expense",
  "loan",
  "payslip",
  "transfer",
  "transaction",
  "settlement",
  "user",
  "role",
  "category",
  "manufacturer",
] as const;

export type HitType = (typeof HIT_TYPES)[number];

export type SearchHit = {
  /** Unique within its type; the palette prefixes it with the type for kbar. */
  id: string;
  title: string;
  /** The line under the title — a code, a counterparty, a total. */
  subtitle: string | null;
  /** Where selecting this hit goes. Always an in-app path. */
  href: string;
};

/** One section of the palette. Groups arrive in registry order. */
export type SearchGroup = { type: HitType; hits: SearchHit[] };

export type SearchResponse = { groups: SearchGroup[] };

/**
 * Below this the query matches most of the database, which is neither useful to
 * read nor cheap to run — sixteen `ILIKE '%a%'` scans on every keystroke.
 * Enforced on the server; the client also declines to ask.
 */
export const MIN_QUERY_LENGTH = 2;

/** Per-section cap. The palette shows a handful of each, not a result page. */
export const PER_TYPE_LIMIT = 5;
