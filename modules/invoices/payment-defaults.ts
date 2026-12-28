/**
 * The account a payment dialog opens on: the first one in the invoice's own
 * currency, falling back to the first account at all.
 *
 * It used to be simply the first account, which — accounts being listed
 * default-first, then by name — was a dinar account for most USD vendor bills.
 * The dialog then showed the bill's USD figure unlabelled next to a converted
 * LYD total, and a payment out of the wrong account was one click away.
 * Paying across currencies stays possible; it just has to be chosen.
 *
 * `accounts` arrive in display order, so "first" keeps the default account
 * ahead of the rest when it matches.
 */
export function defaultPaymentAccountId(
  accounts: readonly { id: string; currency: string }[],
  currency: string,
): string {
  return (accounts.find((a) => a.currency === currency) ?? accounts[0])?.id ?? "";
}
