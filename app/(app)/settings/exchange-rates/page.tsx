import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, getCurrencies } from "@/lib/fx";
import { businessIsoDay } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import { formatDate } from "@/lib/format";
import { quoteRate } from "@/lib/cross-rate";
import { getCalendar } from "@/lib/calendar/calendar";
import { StaticTable } from "@/components/data-table/static-table";
import { getLatestRates, listExchangeRates } from "@/modules/money/service";
import { exchangeRateColumns } from "@/modules/money/columns";
import { recordExchangeRateAction } from "@/modules/money/actions";
import { ExchangeRateForm } from "@/modules/money/components/exchange-rate-form";

export default async function ExchangeRatesPage() {
  await guardPage("settings:read");
  // With one currency there is nothing to have a rate for.
  if ((await getCurrencies()).length < 2) notFound();

  const [main, latest, history, settings] = await Promise.all([
    getMainCurrency(),
    getLatestRates(),
    listExchangeRates(),
    getSettings(),
  ]);

  const user = await getCurrentUser();
  const canManage = can(user, "settings:manage");

  const [locale, calendar] = await Promise.all([getLocale(), getCalendar()]);
  const dict = await getDictionary(locale);
  const t = dict.money.rates;

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />

      {/* Today's rate per currency. A currency with no rate is shown, not
          hidden — the gap is what makes a purchase order in it fail. */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {latest.flatMap(({ currency, rate, bank }) => [
          { currency, name: t.typeCash, rate, missing: <span className="text-destructive">{t.missing}</span> },
          { currency, name: t.typeBank, rate: bank, missing: t.missingBank },
        ]).map(({ currency, name, rate, missing }) => (
          <div key={`${currency}-${name}`} className="rounded-lg border p-4">
            <p className="text-sm text-muted-foreground">
              {currency} · {name}
            </p>
            {rate ? (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  <bdi dir="ltr">{quoteRate(currency, main, Number(rate.rateToMain), locale, 6)}</bdi>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.since.replace(
                    "{date}",
                    formatDate(rate.effectiveFrom, {
                      locale,
                      calendar,
                      timeStyle: "short",
                    }),
                  )}
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">{missing}</p>
            )}
          </div>
        ))}
      </section>

      {canManage && (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">{t.recordTitle}</h2>
          <ExchangeRateForm
            action={recordExchangeRateAction}
            currencies={latest.map((r) => r.currency)}
            mainCurrency={main}
            known={Object.fromEntries(latest.map((r) => [
                r.currency,
                { CASH: r.rate?.rateToMain ?? null, BANK: r.bank?.rateToMain ?? null },
              ]))}
            // Today in the business timezone: the service takes this day as
            // "now", and an earlier one as a backfill from that day's start.
            today={businessIsoDay(new Date(), settings.timezone)}
          />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.historyTitle}</h2>
        <p className="text-sm text-muted-foreground">{t.historyHint}</p>
        <StaticTable
          columns={exchangeRateColumns(main, canManage)}
          rows={history}
          getRowId={(row) => row.id}
          emptyLabel={t.empty}
        />
      </section>
    </Page>
  );
}
