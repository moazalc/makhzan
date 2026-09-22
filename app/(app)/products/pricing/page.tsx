import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { countPriceDrift, getRepriceCandidates } from "@/modules/products/reprice";
import { RepriceTable } from "@/modules/products/components/reprice-table";
import { PricingFilters } from "@/modules/products/components/pricing-filters";
import { listCategoryTree, listManufacturers } from "@/modules/products/service";
import { Page, PageHeader } from "@/components/layout/page";
import { Banner } from "@/components/ui/banner";
import { InfoTooltip } from "@/components/ui/info-tooltip";

// ---------------------------------------------------------------------------
// Repricing, for any selection of products.
//
// The answer to "what about the parts that weren't in this container?" — the
// shipment tab can only ever reach what just landed, so on its own it leaves a
// catalogue with prices from five different years in it. Same table, same
// action; only the filter differs.
// ---------------------------------------------------------------------------

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("products:read");
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.products.pricing;
  const sp = await searchParams;

  const categoryId = one(sp.category) ?? "";
  const manufacturerId = one(sp.manufacturer) ?? "";
  // Out-of-step parts are why anyone opens this screen, so they are what it
  // opens on; `?show=all` is the whole catalogue. (`?drifted=1`, the banner's
  // old link, is the default now and needs no handling.)
  const view: "drifted" | "all" = one(sp.show) === "all" ? "all" : "drifted";

  const [baseCurrency, categories, manufacturers, candidates, driftCount] = await Promise.all([
    getBaseCurrency(),
    listCategoryTree(),
    // The manufacturer filter is a dropdown, so it wants the whole list, not
    // a page of it. A big page size rather than a new service function.
    listManufacturers({ page: 1, pageSize: 1000, q: "", sort: null }),
    getRepriceCandidates({
      categoryId: categoryId || undefined,
      manufacturerId: manufacturerId || undefined,
      driftedOnly: view === "drifted",
    }),
    countPriceDrift(),
  ]);

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <Banner tone="caution">{t.hints.apply}</Banner>

      <PricingFilters
        view={view}
        driftCount={driftCount}
        categoryId={categoryId}
        manufacturerId={manufacturerId}
        categories={categories.map((c) => ({
          id: c.id,
          depth: c.depth,
          label: locale === "en" ? (c.nameEn ?? c.name) : c.name,
        }))}
        manufacturers={manufacturers.rows.map((m) => ({
          id: m.id,
          label: locale === "en" ? (m.nameEn ?? m.name) : m.name,
        }))}
        labels={{
          show: t.show,
          filters: t.filters,
          allCategories: t.allCategories,
          allManufacturers: t.allManufacturers,
          clear: dict.dataTable.clear,
        }}
        help={
          <InfoTooltip label={t.driftedHelp.title}>
            <p className="font-medium">{t.driftedHelp.title}</p>
            <p>{t.driftedHelp.body}</p>
            <p className="text-background/80">{t.driftedHelp.example}</p>
            <p className="text-background/80">{t.driftedHelp.excluded}</p>
          </InfoTooltip>
        }
      />

      {/* The cap is announced, not hidden. A screen that quietly shows the
          first thousand parts of a longer list is a screen that lets someone
          believe they have repriced a catalogue they have only seen a slice
          of. */}
      {candidates.truncated && (
        <Banner tone="caution">
          {t.truncated.replace("{n}", String(candidates.limit))}
        </Banner>
      )}

      {/* Keyed by the selection: the table holds typed margins in state, and a
          new set of rows must start from a clean draft rather than inherit the
          last selection's edits. */}
      <RepriceTable
        key={`${view}|${categoryId}|${manufacturerId}`}
        rows={candidates.rows}
        locale={locale}
        baseCurrency={baseCurrency}
        showHint={false}
      />
    </Page>
  );
}
