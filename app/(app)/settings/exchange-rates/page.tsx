import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { businessIsoDay } from "@/lib/reports/period";
import { getSettings } from "@/modules/settings/service";
import { formatDate, formatNumber } from "@/lib/format";
import { getCalendar } from "@/lib/calendar/calendar";
import { StaticTable } from "@/components/data-table/static-table";
import { getLatestRates, listExchangeRates } from "@/modules/money/service";
import { exchangeRateColumns } from "@/modules/money/columns";
import { recordExchangeRateAction } from "@/modules/money/actions";
import { ExchangeRateForm } from "@/modules/money/components/exchange-rate-form";

export default async function ExchangeRatesPage() {
  await guardPage("settings:read");

  const [base, latest, history, settings] = await Promise.all([
    getBaseCurrency(),
    getLatestRates(),
    listExchangeRates(),
    getSettings(),
  ]);

  const user = await getCurrentUser();
  const canManage = can(user, "settings:manage");

  const [locale, calendar] = await Promise.all([getLocale(), getCalendar()]);
  const dict = await getDictionary(locale);
  const t = dict.money.rates;

  // One card per rate: cash for every currency, plus the bank rate (مصرف)
  // for the dollar, shown even when missing.
  const cards = latest.flatMap(({ currency, rate, bank }) => [
    { currency, rate, label: t.typeCash },
    ...(currency === "USD" ? [{ currency, rate: bank, label: t.typeBank }] : []),
  ]);

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle.replace("{base}", base)} />

      {/* Today's rate per currency. A currency with no rate is shown, not
          hidden — the gap is what makes a purchase order in it fail. */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ currency, rate, label }) => (
          <div key={`${currency}-${label}`} className="rounded-lg border p-4">
            <p className="text-sm text-muted-foreground">
              1 {currency} = ? {base} · {label}
            </p>
            {rate ? (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {formatNumber(rate.rateToBase, locale, {
                    maximumFractionDigits: 6,
                  })}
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
              <p className="mt-1 text-sm text-destructive">{t.missing}</p>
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
            baseCurrency={base}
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
          columns={exchangeRateColumns(base, canManage)}
          rows={history}
          getRowId={(row) => row.id}
          emptyLabel={t.empty}
        />
      </section>
    </Page>
  );
}
