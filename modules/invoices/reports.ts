import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getSettings } from "@/modules/settings/service";
import type { ReportParams, ReportResult } from "@/modules/reports/types";

// ---------------------------------------------------------------------------
// Sales and margin.
//
// Lives here, beside the service whose rules it must not contradict, rather
// than in modules/reports/. `modules/reports/` owns the engine; it must never
// become a second place where invoice semantics are decided.
//
// The correctness rules this query encodes, each of which is a way the number
// can be confidently wrong (design §5):
//
//   R2  Revenue counts VALIDATED | PARTIALLY_PAID | PAID only, at the rate
//       frozen on the document. Credit notes SUBTRACT, in the period of the
//       note's own date — a return in March is March's event, and backdating
//       it would restate a month someone has already read.
//
//   R3  A cost that is not known is NOT zero. Coercing it renders as 100%
//       margin, which is the single most dangerous number this module could
//       print. An uncosted line keeps its revenue but is left out of margin,
//       which is then measured on the lines whose cost IS known; `uncosted`
//       says how many were left out. Only a row with no costed line at all
//       has a blank margin.
//
//   R4  Profit counts from the day the invoice is ISSUED (client decision,
//       2026-10-21). Until the goods leave, the cost is the product's cost
//       frozen on the line at validation; once delivered, the delivery line's
//       own frozen cost replaces it. A credit note reverses cost only for goods
//       that came back to stock — goods that did not are still a cost.
//
//   R1  Every measure is base currency. Revenue is net of tax: tax is collected
//       for the state, not earned.
// ---------------------------------------------------------------------------

export type SalesMarginRow = {
  /** The dimension value — a party id, a product id, or "2026-05". */
  id: string;
  label: string;
  /** Base, net of tax and net of credit notes. */
  revenueBase: string;
  /** Base. Cost of the costed lines only; null when no line has a known cost (R3). */
  cogsBase: string | null;
  /** Revenue of the costed lines minus their cost. */
  marginBase: string | null;
  /** Margin as a percentage of the COSTED revenue, or null alongside a null cost. */
  marginPct: string | null;
  /** Base. The part of `revenueBase` whose cost is known — what margin is measured on. */
  costedRevenueBase: string;
  quantity: string;
  documents: number;
  /** Lines behind this row whose cost is not known. Drives the row's caveat. */
  uncostedLines: number;
  /** The "by invoice" grouping only: the document the row IS. */
  document?: SalesMarginDocument;
};

export type SalesMarginDocument = {
  /** yyyy-mm-dd, in the business timezone. */
  date: string;
  party: string;
  /** A credit note — its row is negative, dated on the day of the return. */
  isReturn: boolean;
  /** The number of the invoice a credit note returns against. */
  credits: string | null;
};

export type SalesMarginExtra = { direction: "sale" | "purchase" };

/**
 * The dimensions this report can be sliced by, as SQL.
 *
 * A whitelist keyed by the dimension's URL value — never interpolated from user
 * input. Adding "by salesperson" later is one entry here plus one in the
 * registry's `dimensions`, which is the whole point of making the knob an
 * engine concept.
 *
 * `category` is deliberately absent: a product may belong to several categories
 * (ProductCategoryOnProduct is many-to-many), so grouping by it would count one
 * sale under each and the rows would not add up to the total. A report whose
 * rows disagree with its own footer is worse than a missing dimension. When it
 * is wanted, it needs a decision about which category is the reporting one, not
 * a join.
 */
const GROUPINGS = {
  // One row per document. A credit note is a document of its own, so a return
  // is its own negative row on the day it happened (R2) — never folded into
  // the invoice it returns, which would restate a period already read.
  invoice: Prisma.raw('i."id"'),
  party: Prisma.raw('i."customerId"'),
  product: Prisma.raw('il."productId"'),
  manufacturer: Prisma.raw('p."manufacturerId"'),
  // Bucketed in the BUSINESS timezone, so a sale at 23:30 on the 31st lands in
  // the month it was made in rather than the month the server was in. Weeks
  // start on the configured week day and are named by their first day.
  day: null,
  week: null,
  month: null,
} as const;

const TIME_GROUPINGS = new Set<string>(["day", "week", "month"]);

type GroupingKey = keyof typeof GROUPINGS;

const isGrouping = (key: string | undefined): key is GroupingKey =>
  !!key && key in GROUPINGS;

type RawRow = {
  id: string | null;
  revenue: Prisma.Decimal;
  cogs: Prisma.Decimal | null;
  costed_revenue: Prisma.Decimal | null;
  quantity: Prisma.Decimal;
  documents: bigint;
  uncosted_lines: bigint;
  costed_lines: bigint;
};

const ZERO = new Prisma.Decimal(0);
const str = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toString();

/**
 * The whole query, in one statement.
 *
 * One function, one set of numbers: the screen, the export and the print route
 * all call this, so there is never a second query that could disagree.
 */
/**
 * Narrows a run to one party without widening the URL surface. The report page
 * never passes it — "by customer" is a dimension there — but the party page's
 * history card asks the same question about one customer, and must get the
 * same numbers the report would show for that customer's row.
 */
export type SalesMarginScope = { partyId?: string };

export async function runSalesMargin(
  params: ReportParams<SalesMarginExtra>,
  scope: SalesMarginScope = {},
): Promise<ReportResult<SalesMarginRow>> {
  await enforce("reports:sales");
  await enforce("invoices:read");

  const current = await runWindow(params, params.period, scope);

  // The comparison runs the SAME function over the other window rather than a
  // second query shaped like it. Two spellings of one question is how the
  // change column ends up disagreeing with the columns it is computed from.
  const previous = params.previous
    ? await runWindow(params, params.previous, scope)
    : null;

  return {
    ...current,
    previous: previous ? { rows: previous.rows, totals: previous.totals } : null,
  };
}

async function runWindow(
  params: ReportParams<SalesMarginExtra>,
  window: { from: Date; to: Date },
  scope: SalesMarginScope,
): Promise<ReportResult<SalesMarginRow>> {
  const partyId = scope.partyId ?? null;
  const settings = await getSettings();
  const timezone = settings.timezone;
  const isPurchase = params.extra.direction === "purchase";
  const direction = isPurchase ? "PURCHASE" : "SALE";
  const grouping: GroupingKey = isGrouping(params.dimension?.key)
    ? (params.dimension!.key as GroupingKey)
    : "party";

  const localDate = Prisma.sql`(i."date" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone})::date`;
  const groupExpr =
    grouping === "month"
      ? Prisma.sql`to_char(${localDate}, 'YYYY-MM')`
      : grouping === "day"
        ? Prisma.sql`to_char(${localDate}, 'YYYY-MM-DD')`
        : grouping === "week"
          ? Prisma.sql`to_char(${localDate} - ((extract(dow FROM ${localDate})::int - ${settings.weekStartDay}::int + 7) % 7), 'YYYY-MM-DD')`
          : Prisma.sql`${GROUPINGS[grouping]}::text`;

  // Cost of goods sold, per invoice line (R4): the delivery's frozen cost for
  // what has left, the cost frozen at validation for what has not. A line
  // whose delivery carried no cost, or whose undelivered part has no expected
  // cost, is uncosted (R3) — it keeps its revenue and drops out of margin.
  //
  // A delivery line with a null invoiceLineId cannot be attributed to revenue
  // at all — that happens when one product appears on two lines of the same
  // invoice, where `soleLineByProduct` refuses to guess which line a pick
  // fulfils. Such a line falls back to its expected cost for the full quantity.
  const rows = await prisma.$queryRaw<RawRow[]>`
    WITH line_costs AS (
      SELECT
        dl."invoiceLineId"                       AS line_id,
        SUM(dl."quantity")                       AS delivered_qty,
        SUM(dl."quantity" * dl."unitCostBase")   AS cost_total,
        bool_or(dl."unitCostBase" IS NULL)       AS unknown
      FROM "DeliveryLine" dl
      WHERE dl."invoiceLineId" IS NOT NULL
      GROUP BY dl."invoiceLineId"
    ),
    -- What a whole sale line cost: actual for the delivered part, expected for
    -- the rest. NULL when either part is unknown.
    line_cost AS (
      SELECT
        il."id" AS line_id,
        CASE
          WHEN COALESCE(lc.unknown, false) THEN NULL
          WHEN il."quantity" > COALESCE(lc.delivered_qty, 0)
           AND il."expectedUnitCostBase" IS NULL THEN NULL
          ELSE COALESCE(lc.cost_total, 0)
             + GREATEST(il."quantity" - COALESCE(lc.delivered_qty, 0), 0)
               * COALESCE(il."expectedUnitCostBase", 0)
        END AS cost
      FROM "InvoiceLine" il
      LEFT JOIN line_costs lc ON lc.line_id = il."id"
    ),
    base AS (
      SELECT
        il."id"                                        AS line_id,
        i."id"                                         AS invoice_id,
        ${groupExpr}                                   AS group_id,
        CASE WHEN i."type" = 'CREDIT_NOTE' THEN -1 ELSE 1 END AS sign,
        il."lineSubtotal" * i."exchangeRate"           AS revenue_gross,
        il."quantity"                                  AS qty,
        il."creditsLineId"                             AS credits_line_id,
        i."returnToStock"                              AS return_to_stock
      FROM "InvoiceLine" il
      JOIN "Invoice" i ON i."id" = il."invoiceId"
      LEFT JOIN "Product" p ON p."id" = il."productId"
      WHERE i."direction" = ${direction}::"InvoiceDirection"
        AND i."status" IN ('VALIDATED', 'PARTIALLY_PAID', 'PAID')
        AND i."date" >= ${window.from}
        AND i."date" <  ${window.to}
        AND (${partyId}::text IS NULL OR i."customerId" = ${partyId})
    ),
    priced AS (
      SELECT
        b.group_id,
        b.invoice_id,
        b.sign * b.revenue_gross AS revenue,
        b.sign * b.qty           AS quantity,
        CASE
          WHEN ${isPurchase} THEN NULL
          -- A credit note whose goods did NOT come back (damaged, a price
          -- credit) reverses revenue only: the goods are gone, their cost stays.
          WHEN b.credits_line_id IS NOT NULL AND NOT b.return_to_stock THEN 0
          -- Goods that came back reverse their cost at the unit cost the
          -- ORIGINAL line carries. Crediting revenue without cost reports a
          -- loss on every return.
          WHEN b.credits_line_id IS NOT NULL THEN
            CASE
              WHEN oc.cost IS NULL OR ol."quantity" = 0 THEN NULL
              ELSE -1 * b.qty * (oc.cost / ol."quantity")
            END
          ELSE c.cost
        END AS cogs
      FROM base b
      LEFT JOIN line_cost c ON c.line_id = b.line_id
      LEFT JOIN "InvoiceLine" ol ON ol."id" = b.credits_line_id
      LEFT JOIN line_cost oc ON oc.line_id = b.credits_line_id
    )
    SELECT
      group_id                                          AS id,
      SUM(revenue)                                      AS revenue,
      -- Cost and revenue of the COSTED lines only (R3). NULL when there are
      -- none, so a row with no known cost at all still reads as unknown.
      SUM(cogs)                                         AS cogs,
      SUM(revenue) FILTER (WHERE cogs IS NOT NULL)      AS costed_revenue,
      SUM(quantity)                                     AS quantity,
      COUNT(DISTINCT invoice_id)                        AS documents,
      COUNT(*) FILTER (WHERE cogs IS NULL)              AS uncosted_lines,
      COUNT(*) FILTER (WHERE cogs IS NOT NULL)          AS costed_lines
    FROM priced
    GROUP BY group_id
  `;

  const ids = rows.map((r) => r.id);
  const documents = grouping === "invoice" ? await resolveDocuments(ids, timezone) : null;
  const labels = documents
    ? new Map([...documents].map(([id, d]) => [id, d.label]))
    : await resolveLabels(grouping, ids);
  const all = rows.map((raw) => {
    const row = toRow(raw, labels);
    const doc = documents?.get(row.id);
    return doc ? { ...row, document: doc.document } : row;
  });

  // The walk-in party is a real number and must not vanish, but it is not a
  // customer: left in the ranking it sits above everyone with the whole till
  // behind it, and the ranking — the only reason to group by party — becomes
  // useless. Split out above the table, still inside the totals.
  //
  // Only on the party dimension of the sale side: by product it is not a row at
  // all, and on the purchase side the party is a vendor.
  const walkIn = grouping === "party" && !isPurchase ? await walkInPartyId() : null;
  const ranked = walkIn ? all.filter((row) => row.id !== walkIn) : all;
  const asides = walkIn
    ? all
        .filter((row) => row.id === walkIn)
        .map((row) => ({
          label: { en: "Counter sales", ar: "مبيعات نقدية" },
          row,
        }))
    : [];

  sortRows(ranked, grouping);

  return {
    rows: ranked,
    totals: totalsOf(all),
    asides,
    meta: {
      rowCount: ranked.length,
      baseCurrency: settings.baseCurrency,
      coverage: isPurchase
        ? undefined
        : {
            costed: sumBig(rows, (r) => r.costed_lines),
            uncosted: sumBig(rows, (r) => r.uncosted_lines),
          },
    },
  };
}

function toRow(
  raw: RawRow,
  labels: Map<string, string>,
): SalesMarginRow {
  const id = raw.id ?? "";
  const revenue = raw.revenue ?? ZERO;
  const cogs = raw.cogs;
  const costedRevenue = raw.costed_revenue ?? ZERO;
  const margin = cogs === null ? null : costedRevenue.minus(cogs);

  return {
    id,
    label: labels.get(id) ?? "—",
    revenueBase: str(revenue),
    cogsBase: cogs === null ? null : str(cogs),
    marginBase: margin === null ? null : str(margin),
    marginPct: marginPct(costedRevenue, margin),
    costedRevenueBase: str(costedRevenue),
    quantity: (raw.quantity ?? ZERO).toDecimalPlaces(3).toString(),
    documents: Number(raw.documents),
    uncostedLines: Number(raw.uncosted_lines),
  };
}

/**
 * Margin as a share of revenue.
 *
 * Undefined at zero revenue rather than infinite: a credit-only month has a
 * margin figure but no percentage that means anything.
 */
function marginPct(revenue: Prisma.Decimal, margin: Prisma.Decimal | null): string | null {
  if (margin === null || revenue.isZero()) return null;
  return margin.dividedBy(revenue).times(100).toDecimalPlaces(2).toString();
}

/**
 * The footer row, summed from the GROUPS rather than averaged across them.
 *
 * The percentage in particular: averaging a 10-dinar sale's margin with a
 * 10,000-dinar sale's weights them equally and shows a margin nobody earned.
 */
function totalsOf(rows: SalesMarginRow[]): SalesMarginRow | null {
  if (rows.length === 0) return null;

  const revenue = rows.reduce((sum, r) => sum.plus(r.revenueBase), ZERO);
  // Same rule as a row (R3): margin over the costed part, blank only when no
  // row has any costed line.
  const costed = rows.filter((r) => r.cogsBase !== null);
  const cogs = costed.length === 0 ? null : costed.reduce((sum, r) => sum.plus(r.cogsBase!), ZERO);
  const costedRevenue = costed.reduce((sum, r) => sum.plus(r.costedRevenueBase), ZERO);
  const margin = cogs === null ? null : costedRevenue.minus(cogs);

  return {
    id: "__total__",
    label: "",
    revenueBase: str(revenue),
    cogsBase: cogs === null ? null : str(cogs),
    marginBase: margin === null ? null : str(margin),
    marginPct: marginPct(costedRevenue, margin),
    costedRevenueBase: str(costedRevenue),
    quantity: rows
      .reduce((sum, r) => sum.plus(r.quantity), ZERO)
      .toDecimalPlaces(3)
      .toString(),
    documents: rows.reduce((sum, r) => sum + r.documents, 0),
    uncostedLines: rows.reduce((sum, r) => sum + r.uncostedLines, 0),
  };
}

/**
 * Biggest first, because that is the order anyone would act on a ranking in —
 * except a time series, which is unreadable in any order but chronological.
 */
function sortRows(rows: SalesMarginRow[], grouping: GroupingKey) {
  // Documents read like a journal: newest first, the way every list of
  // invoices in the app reads.
  if (grouping === "invoice") {
    rows.sort(
      (a, b) =>
        (b.document?.date ?? "").localeCompare(a.document?.date ?? "") || b.label.localeCompare(a.label),
    );
    return;
  }
  if (TIME_GROUPINGS.has(grouping)) {
    rows.sort((a, b) => a.id.localeCompare(b.id));
    return;
  }
  rows.sort((a, b) => Number(b.revenueBase) - Number(a.revenueBase));
}

const sumBig = (rows: RawRow[], pick: (row: RawRow) => bigint) =>
  rows.reduce((sum, row) => sum + Number(pick(row)), 0);

async function walkInPartyId(): Promise<string | null> {
  const party = await prisma.thirdParty.findFirst({
    where: { isWalkIn: true },
    select: { id: true },
  });
  return party?.id ?? null;
}

/**
 * Ids to display names.
 *
 * A separate round trip rather than a join, because the aggregate is over
 * millions of lines and the label set is at most a few hundred rows — and
 * because "no manufacturer" needs a name of its own rather than disappearing,
 * which a join would have to special-case anyway.
 */
async function resolveLabels(
  grouping: GroupingKey,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const known = ids.filter((id): id is string => !!id);
  const labels = new Map<string, string>();

  // A null group is a real bucket: products with no manufacturer, or a
  // free-text line with no product. Dropping it would make the rows disagree
  // with the footer.
  labels.set("", "—");

  if (grouping === "day" || grouping === "month") {
    for (const id of known) labels.set(id, id);
    return labels;
  }

  // A week is named by its span, first day to last, so a reader never has to
  // know which day the business counts a week from.
  if (grouping === "week") {
    for (const id of known) {
      const end = new Date(`${id}T00:00:00Z`);
      end.setUTCDate(end.getUTCDate() + 6);
      labels.set(id, `${id} → ${end.toISOString().slice(0, 10)}`);
    }
    return labels;
  }

  if (grouping === "party") {
    const parties = await prisma.thirdParty.findMany({
      where: { id: { in: known } },
      select: { id: true, name: true, displayName: true },
    });
    for (const p of parties) labels.set(p.id, p.displayName || p.name);
    return labels;
  }

  if (grouping === "product") {
    const products = await prisma.product.findMany({
      where: { id: { in: known } },
      select: { id: true, ref: true, label: true },
    });
    for (const p of products) labels.set(p.id, `${p.ref} — ${p.label}`);
    return labels;
  }

  const makers = await prisma.manufacturer.findMany({
    where: { id: { in: known } },
    select: { id: true, name: true },
  });
  for (const m of makers) labels.set(m.id, m.name);
  return labels;
}

/**
 * The "by invoice" rows' identity: number, local date, party, and for a credit
 * note the invoice it returns against. A walk-in sale shows the name given at
 * the counter when there was one.
 */
async function resolveDocuments(
  ids: (string | null)[],
  timezone: string,
): Promise<Map<string, { label: string; document: SalesMarginDocument }>> {
  const known = ids.filter((id): id is string => !!id);
  const invoices = await prisma.invoice.findMany({
    where: { id: { in: known } },
    select: {
      id: true,
      ref: true,
      number: true,
      type: true,
      date: true,
      walkInName: true,
      customer: { select: { name: true, displayName: true } },
      credits: { select: { ref: true, number: true } },
    },
  });
  const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  return new Map(
    invoices.map((i) => [
      i.id,
      {
        label: i.number ?? i.ref,
        document: {
          date: localDay.format(i.date),
          party: i.walkInName || i.customer.displayName || i.customer.name,
          isReturn: i.type === "CREDIT_NOTE",
          credits: i.credits ? (i.credits.number ?? i.credits.ref) : null,
        },
      },
    ]),
  );
}
