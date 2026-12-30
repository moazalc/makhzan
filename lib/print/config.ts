// ---------------------------------------------------------------------------
// The print engine's single source of truth: which documents exist, which
// columns and switches each one offers, and how a set of choices travels in a
// URL. Pure — no Prisma, no React — so the print screen (client), the print
// routes (server) and the PDF route all read the same list, and the parser can
// be tested on its own.
//
// Adding a document is one entry here plus its component: the screen, the
// parser and the PDF route need nothing else.
// ---------------------------------------------------------------------------

export type Paper = "A4" | "A5" | "A4L";
export type DocLang = "ar" | "en";

/** The on/off switches a document can offer. Absent from a spec = not offered. */
export const PRINT_TOGGLES = ["prices", "notes", "signature", "terms"] as const;
export type PrintToggle = (typeof PRINT_TOGGLES)[number];

export type ColumnSpec = {
  key: string;
  /** The column that names the line. A table without it is meaningless. */
  locked?: boolean;
  /** Hidden along with the totals when "prices" is off. */
  money?: boolean;
  /** Unticked on a first print (the count sheet's system quantity). */
  defaultHidden?: boolean;
};

export type DocSpec = {
  /** First entry is the default on a first print. */
  papers: Paper[];
  columns: ColumnSpec[];
  toggles: PrintToggle[];
  /** The print routes this type renders on. The PDF route renders nothing else. */
  paths: RegExp[];
};

// The part's own markings sit beside our code, as in the product picker: a
// customer or a storeman matches a line by the numbers on the box.
const MONEY_LINE_COLUMNS: ColumnSpec[] = [
  { key: "idx" },
  { key: "code" },
  { key: "description", locked: true },
  { key: "alternativeNumber" },
  { key: "oemNumber" },
  { key: "manufacturer" },
  { key: "qty" },
  { key: "unitPrice", money: true },
  { key: "discount", money: true },
  { key: "tax", money: true },
  { key: "amount", money: true },
];

const STOCK_LINE_COLUMNS: ColumnSpec[] = [
  { key: "idx" },
  { key: "code" },
  { key: "description", locked: true },
  { key: "alternativeNumber" },
  { key: "oemNumber" },
  { key: "manufacturer" },
  { key: "warehouse" },
  { key: "qty" },
];

export const PRINT_DOCS = {
  // Sale invoice, vendor bill and credit note share one remembered set.
  invoice: {
    papers: ["A4", "A5"],
    columns: MONEY_LINE_COLUMNS,
    toggles: ["prices", "notes", "signature", "terms"],
    paths: [/^\/invoices\/[^/]+\/print$/, /^\/invoices\/purchases\/[^/]+\/print$/],
  },
  order: {
    papers: ["A4", "A5"],
    columns: MONEY_LINE_COLUMNS,
    toggles: ["prices", "notes", "signature", "terms"],
    paths: [/^\/invoices\/orders\/[^/]+\/print$/],
  },
  delivery: {
    papers: ["A4", "A5"],
    columns: STOCK_LINE_COLUMNS,
    toggles: ["notes", "signature", "terms"],
    paths: [/^\/invoices\/deliveries\/[^/]+\/print$/],
  },
  receipt: {
    papers: ["A4", "A5"],
    columns: STOCK_LINE_COLUMNS,
    toggles: ["notes", "signature"],
    paths: [/^\/invoices\/purchases\/receipts\/[^/]+\/print$/],
  },
  // Between two of our own warehouses: no party, no money, no terms.
  transfer: {
    papers: ["A4", "A5"],
    columns: [
      { key: "idx" },
      { key: "code" },
      { key: "description", locked: true },
      { key: "alternativeNumber" },
      { key: "oemNumber" },
      { key: "manufacturer" },
      { key: "qty" },
    ],
    toggles: ["notes", "signature"],
    paths: [/^\/products\/warehouses\/transfers\/[^/]+\/print$/],
  },
  // The voucher's signatures ARE the document; they are not a switch.
  voucher: {
    papers: ["A5", "A4"],
    columns: [],
    toggles: [],
    paths: [/^\/banking\/transactions\/[^/]+\/voucher$/],
  },
  payslip: {
    papers: ["A5", "A4"],
    columns: [],
    toggles: ["notes"],
    paths: [/^\/banking\/payslips\/[^/]+\/print$/],
  },
  statement: {
    papers: ["A4", "A5"],
    columns: [
      { key: "date" },
      { key: "ref" },
      { key: "description", locked: true },
      { key: "debit" },
      { key: "credit" },
      { key: "balance" },
    ],
    toggles: [],
    paths: [/^\/third-parties\/[^/]+\/statement$/],
  },
  countSheet: {
    papers: ["A4L", "A4"],
    columns: [
      { key: "code" },
      { key: "description", locked: true },
      { key: "alternativeNumber" },
      { key: "oemNumber" },
      { key: "manufacturer" },
      { key: "unit" },
      // Off by default: a printed system quantity is ticked instead of counted.
      { key: "system", defaultHidden: true },
      { key: "counted" },
    ],
    toggles: ["signature"],
    paths: [/^\/products\/warehouses\/count-sheet$/],
  },
  reorder: {
    papers: ["A4L", "A4"],
    columns: [
      { key: "code" },
      { key: "description", locked: true },
      { key: "alternativeNumber" },
      { key: "oemNumber" },
      { key: "manufacturer" },
      { key: "onHand" },
      { key: "minStock" },
      { key: "shortfall" },
    ],
    toggles: [],
    paths: [/^\/products\/warehouses\/reorder$/],
  },
  // Report columns come from each report's definition; paper and language only.
  report: {
    papers: ["A4L", "A4"],
    columns: [],
    toggles: [],
    paths: [/^\/reports\/[^/]+\/print$/, /^\/books\/trial-balance\/print$/],
  },
} satisfies Record<string, DocSpec>;

export type PrintDocType = keyof typeof PRINT_DOCS;

export function isPrintDocType(value: unknown): value is PrintDocType {
  return typeof value === "string" && Object.hasOwn(PRINT_DOCS, value);
}

export function docSpec(type: PrintDocType): DocSpec {
  return PRINT_DOCS[type];
}

/** The print route a path belongs to, or null — the PDF route's allowlist. */
export function docTypeForPath(pathname: string): PrintDocType | null {
  for (const [type, spec] of Object.entries(PRINT_DOCS) as [PrintDocType, DocSpec][]) {
    if (spec.paths.some((re) => re.test(pathname))) return type;
  }
  return null;
}

/** PDF page margins per paper. The bottom one holds the page-number footer. */
const MARGINS: Record<Paper, { top: string; bottom: string; side: string }> = {
  A4: { top: "12mm", bottom: "16mm", side: "14mm" },
  A4L: { top: "10mm", bottom: "14mm", side: "12mm" },
  A5: { top: "9mm", bottom: "13mm", side: "10mm" },
};

export function pageMargins(paper: Paper) {
  return MARGINS[paper];
}

export type PrintOptions = {
  paper: Paper;
  lang: DocLang;
  /** The currency the figures are shown in; null is the document's own. Never remembered. */
  currency: string | null;
  /** Unticked columns. Stored as the hidden set so a column added later shows. */
  hidden: string[];
  prices: boolean;
  notes: boolean;
  signature: boolean;
  terms: boolean;
  copy: boolean;
};

/** What a first print looks like, before anybody has chosen anything. */
export function defaultOptions(
  type: PrintDocType,
  init: { lang: DocLang; paper?: string | null; hidden?: string[] },
): PrintOptions {
  const spec = docSpec(type);
  const paper = spec.papers.includes(init.paper as Paper) ? (init.paper as Paper) : spec.papers[0];
  const hidden = new Set(spec.columns.filter((c) => c.defaultHidden).map((c) => c.key));
  for (const key of init.hidden ?? []) {
    if (spec.columns.some((c) => c.key === key && !c.locked)) hidden.add(key);
  }
  return {
    paper,
    lang: init.lang,
    currency: null,
    hidden: [...hidden],
    prices: true,
    notes: true,
    signature: true,
    terms: true,
    copy: false,
  };
}

/**
 * Lays whatever was stored or sent over `base`, dropping anything that does not
 * fit this document any more — a column that was removed, a paper it no longer
 * offers. Stale choices are ignored, never an error.
 */
export function sanitizeOptions(type: PrintDocType, raw: unknown, base: PrintOptions): PrintOptions {
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const spec = docSpec(type);
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const columnKeys = new Set(spec.columns.filter((c) => !c.locked).map((c) => c.key));
  return {
    paper: spec.papers.includes(r.paper as Paper) ? (r.paper as Paper) : base.paper,
    lang: r.lang === "ar" || r.lang === "en" ? r.lang : base.lang,
    currency: typeof r.currency === "string" && /^[A-Z]{3}$/.test(r.currency) ? r.currency : base.currency,
    hidden: Array.isArray(r.hidden)
      ? [...new Set(r.hidden.filter((k): k is string => typeof k === "string" && columnKeys.has(k)))]
      : base.hidden,
    prices: bool(r.prices, base.prices),
    notes: bool(r.notes, base.notes),
    signature: bool(r.signature, base.signature),
    terms: bool(r.terms, base.terms),
    copy: bool(r.copy, base.copy),
  };
}

// --- URL form ---------------------------------------------------------------
// Prefixed, because the statement and the reports already carry their own
// filters in the same query string.

export const RENDER_PARAM = "p_render";
const KEYS = { paper: "p_paper", lang: "p_lang", currency: "p_cur", hide: "p_hide", off: "p_off", copy: "p_copy" };

export function optionsToQuery(opts: PrintOptions): URLSearchParams {
  const q = new URLSearchParams();
  q.set(KEYS.paper, opts.paper);
  q.set(KEYS.lang, opts.lang);
  if (opts.currency) q.set(KEYS.currency, opts.currency);
  if (opts.hidden.length) q.set(KEYS.hide, opts.hidden.join(","));
  const off = PRINT_TOGGLES.filter((t) => !opts[t]);
  if (off.length) q.set(KEYS.off, off.join(","));
  if (opts.copy) q.set(KEYS.copy, "1");
  return q;
}

type QueryLike = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined) =>
  (first(v) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function optionsFromQuery(type: PrintDocType, query: QueryLike, base: PrintOptions): PrintOptions {
  const off = new Set(list(query[KEYS.off]));
  return sanitizeOptions(
    type,
    {
      paper: first(query[KEYS.paper]),
      lang: first(query[KEYS.lang]),
      currency: first(query[KEYS.currency]),
      hidden: query[KEYS.hide] === undefined ? undefined : list(query[KEYS.hide]),
      prices: !off.has("prices"),
      notes: !off.has("notes"),
      signature: !off.has("signature"),
      terms: !off.has("terms"),
      copy: first(query[KEYS.copy]) === "1",
    },
    base,
  );
}

/** Every key the engine owns, so the print screen can strip them off a URL. */
export function isPrintParam(key: string): boolean {
  return key === RENDER_PARAM || Object.values(KEYS).includes(key);
}

// --- What a document reads --------------------------------------------------

export type PrintView = {
  paper: Paper;
  lang: DocLang;
  currency: string | null;
  copy: boolean;
  /** Whether a column prints. Unknown keys print: a document's own columns win. */
  col: (key: string) => boolean;
  prices: boolean;
  notes: boolean;
  signature: boolean;
  terms: boolean;
};

/**
 * The options as a document consumes them. A switch the document does not offer
 * reads as ON, so a document keeps its normal shape for anything not offered.
 */
export function printView(type: PrintDocType, opts: PrintOptions): PrintView {
  const spec = docSpec(type);
  const offered = (t: PrintToggle) => spec.toggles.includes(t);
  const on = (t: PrintToggle) => !offered(t) || opts[t];
  const prices = on("prices");
  const hidden = new Set(opts.hidden);
  const byKey = new Map(spec.columns.map((c) => [c.key, c]));
  return {
    paper: opts.paper,
    lang: opts.lang,
    currency: opts.currency,
    copy: opts.copy,
    prices,
    notes: on("notes"),
    signature: on("signature"),
    terms: on("terms"),
    col: (key) => {
      const c = byKey.get(key);
      if (!c) return true;
      if (c.money && !prices) return false;
      return c.locked || !hidden.has(key);
    },
  };
}

/** What a document component receives from its print route. */
export type DocumentPrint = {
  view: PrintView;
  /** The company's terms in the document's language. */
  terms?: string | null;
  /** The "Copy" stamp text, when asked for. */
  stamp?: string | null;
};

/** A document rendered outside the print engine (tests): everything on, its default paper. */
export function defaultPrint(type: PrintDocType): DocumentPrint {
  return { view: printView(type, defaultOptions(type, { lang: "en" })) };
}
