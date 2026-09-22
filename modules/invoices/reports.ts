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
//       print. Unknown cost leaves the margin blank and increments `uncosted`.
//
//   R4  Margin is measured on DELIVERY. Goods that have not left have no cost
//       of sale, so an undelivered invoice is revenue-to-come, not margin.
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
  /** Base. Null when any line behind this row has no known cost (R3). */
  cogsBase: string | null;
  marginBase: string | null;
  /** Margin as a percentage of revenue, or null alongside a null cost. */
  marginPct: string | null;
  quantity: string;
  documents: number;
  /** Lines behind this row whose cost is not known. Drives the row's caveat. */
  uncostedLines: number;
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
  party: Prisma.raw('i."customerId"'),
  product: Prisma.raw('il."productId"'),
  manufacturer: Prisma.raw('p."manufacturerId"'),
  // Bucketed in the BUSINESS timezone, so a sale at 23:30 on the 31st lands in
  // the month it was made in rather than the month the server was in.
  month: null,
} as const;

type GroupingKey = keyof typeof GROUPINGS;

const isGrouping = (key: string | undefined): key is GroupingKey =>
  !!key && key in GROUPINGS;

type RawRow = {
  id: string | null;
  revenue: Prisma.Decimal;
  cogs: Prisma.Decimal | null;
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

  const groupExpr =
    grouping === "month"
      ? Prisma.sql`to_char(i."date" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM')`
      : Prisma.sql`${GROUPINGS[grouping]}::text`;

  // Cost of goods sold, per invoice line, from the snapshot frozen when the
  // goods left. `bool_or(... IS NULL)` is what keeps R3 honest: a line whose
  // delivery carried no cost poisons its own group rather than summing to a
  // smaller-than-real cost, which would read as a larger-than-real margin.
  //
  // A delivery line with a null invoiceLineId cannot be attributed to revenue
  // at all — that happens when one product appears on two lines of the same
  // invoice, where `soleLineByProduct` refuses to guess which line a pick
  // fulfils. Those lines are simply absent here, so the invoice line they
  // belong to reads as uncosted, which is exactly what it is.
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
    base AS (
      SELECT
        il."id"                                        AS line_id,
        i."id"                                         AS invoice_id,
        ${groupExpr}                                   AS group_id,
        CASE WHEN i."type" = 'CREDIT_NOTE' THEN -1 ELSE 1 END AS sign,
        il."lineSubtotal" * i."exchangeRate"           AS revenue_gross,
        il."quantity"                                  AS qty,
        il."creditsLineId"                             AS credits_line_id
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
          -- A credit note reverses the cost of the goods that came back, at the
          -- unit cost the ORIGINAL line left the warehouse at. Crediting the
          -- revenue without the cost reports a loss on every return.
          WHEN b.credits_line_id IS NOT NULL THEN
            CASE
              WHEN oc.unknown OR oc.delivered_qty IS NULL OR oc.delivered_qty = 0 THEN NULL
              ELSE -1 * b.qty * (oc.cost_total / oc.delivered_qty)
            END
          WHEN lc.line_id IS NULL OR lc.unknown THEN NULL
          ELSE lc.cost_total
        END AS cogs
      FROM base b
      LEFT JOIN line_costs lc ON lc.line_id = b.line_id
      LEFT JOIN line_costs oc ON oc.line_id = b.credits_line_id
    )
    SELECT
      group_id                                          AS id,
      SUM(revenue)                                      AS revenue,
      -- NULL for the whole group as soon as ONE line is uncosted. Summing the
      -- known part would understate cost, which overstates margin — the wrong
      -- direction to be wrong in.
      CASE WHEN bool_or(cogs IS NULL) THEN NULL ELSE SUM(cogs) END AS cogs,
      SUM(quantity)                                     AS quantity,
      COUNT(DISTINCT invoice_id)                        AS documents,
      COUNT(*) FILTER (WHERE cogs IS NULL)              AS uncosted_lines,
      COUNT(*) FILTER (WHERE cogs IS NOT NULL)          AS costed_lines
    FROM priced
    GROUP BY group_id
  `;

  const labels = await resolveLabels(grouping, rows.map((r) => r.id));
  const all = rows.map((raw) => toRow(raw, labels));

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
  const margin = cogs === null ? null : revenue.minus(cogs);

  return {
    id,
    label: labels.get(id) ?? "—",
    revenueBase: str(revenue),
    cogsBase: cogs === null ? null : str(cogs),
    marginBase: margin === null ? null : str(margin),
    marginPct: marginPct(revenue, margin),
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
  const anyUncosted = rows.some((r) => r.cogsBase === null);
  const cogs = anyUncosted
    ? null
    : rows.reduce((sum, r) => sum.plus(r.cogsBase!), ZERO);
  const margin = cogs === null ? null : revenue.minus(cogs);

  return {
    id: "__total__",
    label: "",
    revenueBase: str(revenue),
    cogsBase: cogs === null ? null : str(cogs),
    marginBase: margin === null ? null : str(margin),
    marginPct: marginPct(revenue, margin),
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
  if (grouping === "month") {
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

  if (grouping === "month") {
    for (const id of known) labels.set(id, id);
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
