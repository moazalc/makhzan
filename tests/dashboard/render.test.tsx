import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { KpiTiles } from "@/components/dashboard/kpi-tiles";
import { TodayList, parseTodayFilter, type TodayGroup } from "@/components/dashboard/today-list";
import type { SalesPulse } from "@/modules/invoices/sales-pulse";

// ---------------------------------------------------------------------------
// The dashboard as MARKUP (2026-09-22 redesign). The components are pure
// functions of their props, so no database — and the claims worth pinning are
// invisible to a service test:
//
//   1. A margin that is not known renders as "not known", never as a number.
//      R3 in modules/invoices/reports.ts: a zero cost reads as 100% margin.
//   2. Every Today chip is a LINK, and a group with nothing in it keeps its
//      chip at 0 instead of vanishing — the layout does not change shape.
//   3. A stale `?today=` for a group the viewer cannot see falls back to All.
// ---------------------------------------------------------------------------

const dec = (v: string) => new Prisma.Decimal(v);

const pulse = (over: Partial<SalesPulse["month"]> = {}): SalesPulse => ({
  currency: "LYD",
  month: { revenue: "1200", margin: "300", marginPct: "25", uncostedLines: 0, ...over },
  previous: { revenue: "1000", margin: "200", marginPct: "20", uncostedLines: 0 },
  comparison: { from: "2026-08-01", to: "2026-08-22" },
  trend: [],
});

async function tiles(sales: SalesPulse) {
  const dict = await getDictionary("en");
  return renderToStaticMarkup(
    <KpiTiles
      sales={sales}
      cash={[{ currency: "LYD", total: dec("500") }]}
      cashFlow={{ currency: "LYD", inflow: "12540", outflow: "360245" }}
      credit={{ receivable: [{ currency: "USD", total: dec("17201") }], payable: [] }}
      aging={null}
      month="2026-09"
      ctx={{ locale: "en", mainCurrency: "USD", perMain: { USD: "1", LYD: "5" } }}
      d={dict.dashboard}
    />,
  );
}

describe("KpiTiles", () => {
  it("compares sales with the same days of last month", async () => {
    const html = await tiles(pulse());
    expect(html).toContain("Sales · September");
    expect(html).toContain("▲ 20%");
    expect(html).toContain("vs same days of August");
  });

  it("says a margin is not known rather than printing one (R3)", async () => {
    const html = await tiles(pulse({ margin: null, marginPct: null, uncostedLines: 3 }));
    expect(html).toContain("Not known yet");
    expect(html).toContain("3 lines have no cost");
  });

  it("states cash in the main currency, the dinars under it, and the month's flow", async () => {
    const html = await tiles(pulse());
    const lyd = (v: string) => formatMoney(v, "LYD", "en");
    expect(html).toContain(formatMoney("100", "USD", "en"));
    expect(html).toContain(lyd("500"));
    expect(html).toContain(`In ${lyd("12540")}`);
    expect(html).toContain(`Out ${lyd("360245")}`);
    // Nothing owed by us is a statement, not a blank.
    expect(html).toContain("Nothing");
  });
});

const groups: TodayGroup[] = [
  {
    key: "collect",
    count: 5,
    viewAllHref: "/invoices",
    rows: ["a", "b", "c", "d", "e"].map((id) => ({
      id,
      href: `/invoices/${id}`,
      title: `Party ${id}`,
      detail: "10 days late",
    })),
  },
  { key: "reorder", count: 0, viewAllHref: "/products/warehouses/reorder", rows: [] },
];

async function today(active: string | undefined) {
  const dict = await getDictionary("en");
  return renderToStaticMarkup(
    <TodayList groups={groups} active={parseTodayFilter(active)} locale="en" d={dict.dashboard.today} />,
  );
}

describe("TodayList", () => {
  it("shows three rows per group in All, with a link to the rest", async () => {
    const html = await today(undefined);
    expect(html).toContain("Party c");
    expect(html).not.toContain("Party d");
    expect(html).toContain("2 more");
  });

  it("keeps an empty group's chip, at zero, as a link", async () => {
    const html = await today(undefined);
    expect(html).toMatch(/href="\/\?today=reorder"[^>]*>Reorder<span[^>]*>0<\/span>/);
  });

  it("shows every row a chip was given", async () => {
    const html = await today("collect");
    expect(html).toContain("Party e");
  });

  it("says so when a chosen group is empty", async () => {
    const html = await today("reorder");
    expect(html).toContain("Nothing here right now.");
  });

  it("falls back to All for a group the viewer cannot see", async () => {
    const html = await today("tills");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("Party a");
  });
});
