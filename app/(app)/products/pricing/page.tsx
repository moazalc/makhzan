import Link from "next/link";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { getRepriceCandidates } from "@/modules/products/reprice";
import { RepriceTable } from "@/modules/products/components/reprice-table";
import { listCategoryTree, listManufacturers } from "@/modules/products/service";
import { Page, PageHeader } from "@/components/layout/page";
import { Banner } from "@/components/ui/banner";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { FormGrid } from "@/components/layout/form";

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
  const driftedOnly = one(sp.drifted) === "1";

  const [baseCurrency, categories, manufacturers, candidates] = await Promise.all([
    getBaseCurrency(),
    listCategoryTree(),
    // The manufacturer filter is a dropdown, so it wants the whole list, not
    // a page of it. A big page size rather than a new service function.
    listManufacturers({ page: 1, pageSize: 1000, q: "", sort: null }),
    getRepriceCandidates({
      categoryId: categoryId || undefined,
      manufacturerId: manufacturerId || undefined,
      driftedOnly,
    }),
  ]);

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />

      {/* Rendered here rather than by the table, so it sits directly under the
          heading instead of below the filter bar. */}
      <Banner tone="caution">{t.hints.apply}</Banner>

      {/* A plain GET form: the filter belongs in the URL so a selection can be
          linked to and come back the same — the drift banner links straight
          into `?drifted=1`. */}
      <form method="get" className="space-y-3">
        {/* Text search is NOT here: it lives in the table itself, where it can
            filter without a round trip and so without discarding margins the
            user has already typed. These three change WHICH products are
            loaded, which is a server question. */}
        <FormGrid columns={3}>
          <Field id="category" label={t.allCategories}>
            <Select id="category" name="category" defaultValue={categoryId}>
              <option value="">{t.allCategories}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {"— ".repeat(c.depth)}
                  {locale === "en" ? (c.nameEn ?? c.name) : c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="manufacturer" label={t.allManufacturers}>
            <Select id="manufacturer" name="manufacturer" defaultValue={manufacturerId}>
              <option value="">{t.allManufacturers}</option>
              {manufacturers.rows.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormGrid>
        <div className="flex flex-wrap items-center gap-4">
          <Label className="flex items-center gap-2">
            <Checkbox name="drifted" value="1" defaultChecked={driftedOnly} />
            <span className="text-sm">{t.driftedOnly}</span>
            {/* "Out of step" is jargon this app invented; the filter is useless
                to anyone who has to guess what it means. */}
            <InfoTooltip label={t.driftedHelp.title}>
              <p className="font-medium">{t.driftedHelp.title}</p>
              <p>{t.driftedHelp.body}</p>
              <p className="text-background/80">{t.driftedHelp.example}</p>
              <p className="text-background/80">{t.driftedHelp.excluded}</p>
            </InfoTooltip>
          </Label>
          <Button type="submit" variant="secondary" size="sm">
            {dict.dataTable.searchPlaceholder}
          </Button>
          {(categoryId || manufacturerId || driftedOnly) && (
            <Link href="/products/pricing" className="text-sm text-muted-foreground underline">
              {dict.dataTable.clear}
            </Link>
          )}
        </div>
      </form>

      {/* The cap is announced, not hidden. A screen that quietly shows the
          first thousand parts of a longer list is a screen that lets someone
          believe they have repriced a catalogue they have only seen a slice
          of. */}
      {candidates.truncated && (
        <Banner tone="caution">
          {t.truncated.replace("{n}", String(candidates.limit))}
        </Banner>
      )}

      <RepriceTable
        rows={candidates.rows}
        locale={locale}
        baseCurrency={baseCurrency}
        showHint={false}
      />
    </Page>
  );
}
