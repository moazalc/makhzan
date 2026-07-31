import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";
import { formatNumber } from "@/lib/format";
import { StaticTable } from "@/components/data-table/static-table";
import { getLatestRates, listExchangeRates } from "@/modules/money/service";
import { exchangeRateColumns } from "@/modules/money/columns";
import { recordExchangeRateAction } from "@/modules/money/actions";
import { ExchangeRateForm } from "@/modules/money/components/exchange-rate-form";

export default async function ExchangeRatesPage() {
  await guardPage("settings:read");

  const [base, latest, history] = await Promise.all([
    getBaseCurrency(),
    getLatestRates(),
    listExchangeRates(),
  ]);

  const user = await getCurrentUser();
  const canManage = can(user, "settings:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.money.rates;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">
          {t.subtitle.replace("{base}", base)}
        </p>
      </div>

      {/* Today's rate per currency. A currency with no rate is shown, not
          hidden — the gap is what makes a purchase order in it fail. */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {latest.map(({ currency, rate }) => (
          <div key={currency} className="rounded-lg border p-4">
            <p className="text-sm text-muted-foreground">
              1 {currency} = ? {base}
            </p>
            {rate ? (
              <>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {formatNumber(rate.rateToBase, locale, { maximumFractionDigits: 6 })}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.since.replace("{date}", rate.effectiveFrom)}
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
            today={new Date().toISOString().slice(0, 10)}
          />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">{t.historyTitle}</h2>
        <p className="text-sm text-muted-foreground">{t.historyHint}</p>
        <StaticTable
          columns={exchangeRateColumns(base)}
          rows={history}
          getRowId={(row) => row.id}
          emptyLabel={t.empty}
        />
      </section>
    </div>
  );
}
