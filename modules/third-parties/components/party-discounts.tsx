import { SectionCard } from "@/components/layout/detail";
import { MoneyPair, moneyText, type MoneyContext } from "@/components/ui/money-pair";
import { formatNumber } from "@/lib/format";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { effectiveRate, type DiscountPosition, type PartyDiscounts } from "../discounts";

/**
 * Discounts given and received, beside the statement.
 *
 * A sibling of the statement, never a section of it: every balance above this
 * card is already net of every figure in it (see `getPartyDiscounts`), so the
 * card carries a note saying so. Without that line a reader has no way to tell
 * whether the discount still has to come off what they owe.
 *
 * Per currency and never totalled, the same rule the statement blocks follow; an
 * old dinar position leads with its main value.
 * No red/green here either — a discount is not an obligation and has no
 * direction to colour; the two headings say who gave what.
 */
export function PartyDiscountsCard({
  discounts,
  ctx,
  t,
}: {
  discounts: PartyDiscounts;
  ctx: MoneyContext;
  t: Dictionary["thirdParties"]["statement"]["discounts"];
}) {
  const sides = [
    { key: "given", label: t.given, positions: discounts.given },
    { key: "received", label: t.received, positions: discounts.received },
  ].filter((side) => side.positions.length > 0);

  return (
    <SectionCard title={t.title}>
      {sides.length === 0 ? (
        <p className="py-2 text-muted-foreground">{t.empty}</p>
      ) : (
        <div className="space-y-5">
          {sides.map((side) => (
            <div key={side.key} className="space-y-2">
              <p className="font-medium">{side.label}</p>
              <div className="flex flex-wrap gap-x-8 gap-y-3">
                {side.positions.map((position) => (
                  <DiscountFigure
                    key={position.currency}
                    position={position}
                    ctx={ctx}
                    t={t}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="mt-5 border-t pt-3 text-sm text-muted-foreground">{t.note}</p>
    </SectionCard>
  );
}

function DiscountFigure({
  position,
  ctx,
  t,
}: {
  position: DiscountPosition;
  ctx: MoneyContext;
  t: Dictionary["thirdParties"]["statement"]["discounts"];
}) {
  const { locale } = ctx;
  const rate = effectiveRate(position);

  return (
    <div>
      <p className="text-lg font-semibold tabular-nums">
        <MoneyPair amount={position.discount} currency={position.currency} main={position.discountMain} ctx={ctx} />
        {/* The rate is what makes the money mean something: 4,000 off is a
            rounding error on a million and a giveaway on twelve thousand. */}
        {rate !== null && (
          <span className="ms-2 text-sm font-normal text-muted-foreground tabular-nums">
            {formatNumber(rate, locale, { maximumFractionDigits: 1 })}%
          </span>
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {t.gross}: <span className="tabular-nums">
          {moneyText(position.gross, position.currency, ctx, position.grossMain)}
        </span>
        {" · "}
        {t.invoices.replace("{count}", formatNumber(position.invoiceCount, locale))}
      </p>
    </div>
  );
}
