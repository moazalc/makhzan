import "server-only";
import { postSource } from "@/lib/ledger/shadow";
import {
  Prisma,
  type CreditDirection,
  type Currency,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import { nextRef } from "@/lib/sequence";
import { invoiceRemaining, settledStatus } from "@/lib/invoice-remaining";
import { rateOn } from "@/lib/fx";
import { mainValue, plusMain } from "@/lib/measure";
import { contains, searchWhere } from "@/lib/search";
import { BankError, postCreditEntry } from "./service";
import type { PartySettlementInput } from "./schema";

/**
 * Settlements between third parties — حوالة and مقاصة.
 *
 * ## One operation, not two
 *
 * "Customer A pays vendor B on my behalf", "A transfers what they owe me to C",
 * and "net A's receivable against A's own payable" look like three features and
 * are one. Each is two ledger legs where **one leg costs me exactly what the
 * other gains**, and same-party netting is simply the case where both legs name
 * the same party. So there is no kind enum: the legs say what happened, and a
 * fourth case nobody has thought of yet works without a schema change.
 *
 * ## The invariant
 *
 * Measure each leg by its effect on my net position:
 *
 *     effect = direction === RECEIVABLE ?  amountDelta : −amountDelta
 *
 * A RECEIVABLE going up is worth more to me; a PAYABLE going up is worth less.
 * A settlement requires `effect(from) + effect(to) === 0` in base — the `from`
 * leg costs, the `to` leg gains, and neither creates value. Without that check
 * this screen is a way to write off a debt and call it a transfer, so the sign
 * is enforced, not just the magnitude.
 *
 * ## No cash
 *
 * Both legs post with `cashTxnId: null`. No bank account is touched and no
 * `AccountTransaction` is written — the money, if it ever moved, moved between
 * two other people. That is the whole point of a حوالة.
 */

const dec = (v: string | number) => new Prisma.Decimal(v);

/**
 * What this leg is worth to us, signed. Positive = we are better off.
 *
 * Isolated and exported for the same reason as `splitDebitCredit`: the
 * RECEIVABLE/PAYABLE flip is the single most likely thing to be silently
 * inverted, and a settlement that gets it wrong balances arithmetically while
 * meaning the opposite.
 */
export function positionEffect(
  direction: CreditDirection,
  amountDelta: Prisma.Decimal,
): Prisma.Decimal {
  return direction === "RECEIVABLE" ? amountDelta : amountDelta.negated();
}

/**
 * The signed ledger delta for a leg, given which side of the settlement it is.
 *
 * `from` must cost us the amount, `to` must gain it — so the same direction
 * yields opposite deltas depending on the side, which is exactly the confusion
 * `positionEffect` exists to make checkable.
 */
export function legDelta(
  side: "from" | "to",
  direction: CreditDirection,
  amount: Prisma.Decimal,
): Prisma.Decimal {
  const wanted = side === "from" ? amount.negated() : amount;
  // effect = ±delta, so delta = ±effect — invert for PAYABLE.
  return direction === "RECEIVABLE" ? wanted : wanted.negated();
}

export const SETTLEMENT_SORTABLE = ["ref", "valueDate", "createdAt"] as const;

const settlementInclude = {
  fromParty: { select: { id: true, code: true, name: true, displayName: true } },
  toParty: { select: { id: true, code: true, name: true, displayName: true } },
} satisfies Prisma.PartySettlementInclude;

type SettlementRecord = Prisma.PartySettlementGetPayload<{
  include: typeof settlementInclude;
}>;
/** With what each leg was worth in the main currency, from the entries it booked. */
export type SettlementRow = SettlementRecord & {
  fromMain: Prisma.Decimal | null;
  toMain: Prisma.Decimal | null;
};

async function withWorth(rows: SettlementRecord[]): Promise<SettlementRow[]> {
  const entries = await prisma.creditEntry.findMany({
    where: { sourceType: "SETTLEMENT", sourceId: { in: rows.map((r) => r.id) } },
    select: { sourceId: true, counterpartyId: true, direction: true, currency: true, amountDeltaMain: true },
  });
  const worth = (id: string, party: string, direction: string, currency: string) =>
    entries
      .find((e) => e.sourceId === id && e.counterpartyId === party && e.direction === direction && e.currency === currency)
      ?.amountDeltaMain?.abs() ?? null;
  return rows.map((r) => ({
    ...r,
    fromMain: worth(r.id, r.fromPartyId, r.fromDirection, r.fromCurrency),
    toMain: worth(r.id, r.toPartyId, r.toDirection, r.toCurrency),
  }));
}

export type ListSettlementsParams = ListParams & {
  partyId?: string;
  currency?: Currency[];
  dateFrom?: Date;
  dateTo?: Date;
};

export async function listPartySettlements(params: ListSettlementsParams) {
  await enforce("banking:read");
  const where: Prisma.PartySettlementWhereInput = {};
  // A party filter must match EITHER leg — "settlements involving X" is the
  // only question anyone asks, and X is as often the destination as the source.
  if (params.partyId) {
    where.OR = [{ fromPartyId: params.partyId }, { toPartyId: params.partyId }];
  }
  if (params.currency?.length) {
    where.AND = [
      {
        OR: [
          { fromCurrency: { in: params.currency } },
          { toCurrency: { in: params.currency } },
        ],
      },
    ];
  }
  if (params.dateFrom || params.dateTo) {
    where.valueDate = {
      ...(params.dateFrom && { gte: params.dateFrom }),
      ...(params.dateTo && { lte: params.dateTo }),
    };
  }
  const search = searchWhere(params.q, (t) => [
    { ref: contains(t) },
    { note: contains(t) },
    { fromParty: { name: contains(t) } },
    { fromParty: { displayName: contains(t) } },
    { toParty: { name: contains(t) } },
    { toParty: { displayName: contains(t) } },
  ]);
  if (search) where.AND = [...(Array.isArray(where.AND) ? where.AND : []), ...search.AND];

  const orderBy: Prisma.PartySettlementOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.partySettlement.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: settlementInclude,
    }),
    prisma.partySettlement.count({ where }),
  ]);
  return { rows: await withWorth(rows), total };
}

export async function getPartySettlement(id: string) {
  await enforce("banking:read");
  const row = await prisma.partySettlement.findUnique({
    where: { id },
    include: settlementInclude,
  });
  return row ? (await withWorth([row]))[0] : null;
}

/**
 * The two آجل rows a settlement wrote, for its detail page.
 *
 * Read back from the ledger rather than re-derived from the settlement's own
 * columns: the point of showing them is to prove what was actually posted, and
 * a display recomputed from the same inputs would agree with itself even if the
 * posting were wrong.
 */
export async function getSettlementEntries(settlementId: string) {
  await enforce("banking:read");
  return prisma.creditEntry.findMany({
    where: { sourceType: "SETTLEMENT", sourceId: settlementId },
    orderBy: { createdAt: "asc" },
    include: {
      counterparty: { select: { id: true, code: true, name: true, displayName: true } },
    },
  });
}

export type SettlementEntryRow = Awaited<ReturnType<typeof getSettlementEntries>>[number];

/**
 * What a settlement took off a party's debt comes off their invoices too, or the
 * aging would go on asking for it. Debt with no invoice behind it (an opening
 * balance) goes first, as for money taken by hand; then the oldest invoices.
 *
 * No cash moved, so the debt leaves at what it was booked at and the invoice
 * itself gains or loses nothing on exchange.
 */
async function closeInvoices(
  tx: Prisma.TransactionClient,
  settlementId: string,
  leg: { counterpartyId: string; currency: Currency; direction: CreditDirection; amountDelta: Prisma.Decimal },
) {
  const { counterpartyId, currency, direction } = leg;
  const side = direction === "RECEIVABLE" ? "SALE" : "PURCHASE";
  // Locked before they are read, as every payment does.
  await tx.$queryRaw`
    SELECT 1 FROM "Invoice"
    WHERE "customerId" = ${counterpartyId} AND "currency" = ${currency}::"Currency"
      AND "direction" = ${side}::"InvoiceDirection" AND "status" IN ('VALIDATED', 'PARTIALLY_PAID')
    ORDER BY "id" FOR UPDATE`;
  const [open, balance] = [
    await tx.invoice.findMany({
      where: { customerId: counterpartyId, currency, type: "INVOICE", direction: side, status: { in: ["VALIDATED", "PARTIALLY_PAID"] } },
      select: {
        id: true, total: true, paidAmount: true, paidAmountMain: true, lateDiscount: true, rateToMain: true,
        creditNotes: { select: { status: true, total: true, refundedAmount: true } },
      },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    }),
    await tx.creditBalance.findUnique({
      where: { counterpartyId_currency_direction: { counterpartyId, currency, direction } },
      select: { balance: true },
    }),
  ];
  const owing = open.filter((i) => invoiceRemaining(i).greaterThan(0));
  const onInvoices = owing.reduce((sum, i) => sum.plus(invoiceRemaining(i)), dec(0));
  // The invoices may not ask for more than is still owed.
  let left = Prisma.Decimal.min(leg.amountDelta.abs(), onInvoices.minus(balance?.balance ?? 0));
  for (const invoice of owing) {
    if (left.lessThanOrEqualTo(0)) break;
    const amount = Prisma.Decimal.min(left, invoiceRemaining(invoice));
    left = left.minus(amount);
    const amountMain = mainValue(amount, invoice.rateToMain);
    await tx.paymentAllocation.create({
      data: {
        invoiceId: invoice.id,
        settlementId,
        amount,
        rateToMain: invoice.rateToMain,
        amountMain,
        fxGainLossMain: amountMain && dec(0),
      },
    });
    const paidAmount = invoice.paidAmount.plus(amount);
    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount,
        paidAmountMain: plusMain(invoice.paidAmountMain, amountMain),
        status: settledStatus({ ...invoice, paidAmount }),
      },
    });
  }
}

export async function createPartySettlement(input: PartySettlementInput) {
  await enforce("banking:settle");
  const user = await getCurrentUser();

  const fromAmount = dec(input.fromAmount);
  if (fromAmount.lessThanOrEqualTo(0)) throw new BankError("INVALID_AMOUNT");

  const sameCurrency = input.fromCurrency === input.toCurrency;
  // Same party, same currency, same direction is a no-op that would post two
  // canceling rows and clutter the statement. Note that same PARTY alone is
  // fine — that is مقاصة, the netting case, and it is supported on purpose.
  if (
    input.fromPartyId === input.toPartyId &&
    sameCurrency &&
    input.fromDirection === input.toDirection
  ) {
    throw new BankError("SETTLEMENT_NO_OP");
  }

  // Same currency → the rate is 1 and the amounts match. Different → the
  // parties must have agreed a rate; we never guess one for a negotiated deal.
  let rate: Prisma.Decimal;
  let toAmount: Prisma.Decimal;
  if (sameCurrency) {
    rate = dec(1);
    toAmount = fromAmount;
  } else {
    if (!input.rate) throw new BankError("RATE_REQUIRED");
    rate = dec(input.rate);
    if (rate.lessThanOrEqualTo(0)) throw new BankError("RATE_REQUIRED");
    toAmount = fromAmount.times(rate).toDecimalPlaces(2);
  }

  const valueDate = input.date ? new Date(input.date) : new Date();

  return prisma.$transaction(async (tx) => {
    // Sequential, not Promise.all: one interactive transaction holds one
    // connection (see the note on createTransfer).
    const fromParty = await tx.thirdParty.findUnique({
      where: { id: input.fromPartyId },
      select: { id: true },
    });
    const toParty =
      input.toPartyId === input.fromPartyId
        ? fromParty
        : await tx.thirdParty.findUnique({
            where: { id: input.toPartyId },
            select: { id: true },
          });
    if (!fromParty || !toParty) throw new BankError("PARTY_NOT_FOUND");

    // The book rates the two legs will freeze. Read here rather than left to
    // `postCreditEntry` so the stored `fxDifferenceMain` is guaranteed to be
    // the difference the entries actually booked, not a second opinion.
    const fromRate = await rateOn(input.fromCurrency, valueDate, tx);
    const toRate = sameCurrency
      ? fromRate
      : await rateOn(input.toCurrency, valueDate, tx);

    const fromDelta = legDelta("from", input.fromDirection, fromAmount);
    const toDelta = legDelta("to", input.toDirection, toAmount);

    // Both legs valued in the one currency they share, the main one. The effects
    // cannot be compared in the leg currencies, which may differ.
    const fromEffect = positionEffect(input.fromDirection, mainValue(fromDelta, fromRate));
    const toEffect = positionEffect(input.toDirection, mainValue(toDelta, toRate));

    // Note what this is and is not. Because `legDelta` DERIVES each delta from
    // its side, "from costs, to gains" holds by construction — no user input can
    // violate it, and this is an assertion that would only fire if `legDelta`
    // regressed, not a validation of the form. That is worth keeping: it is the
    // difference between a refactor breaking a test and a refactor quietly
    // writing off debts. `tests/banking/settlements.test.ts` is what actually
    // proves the property.
    if (!fromEffect.isNegative() || !toEffect.isPositive()) {
      throw new BankError("SETTLEMENT_UNBALANCED");
    }

    const fxDifferenceMain = fromEffect.plus(toEffect);
    // Same currency means both legs took the same book rate, so they must
    // cancel exactly. A residue here means an upstream assumption broke and
    // posting would be worse than refusing.
    if (sameCurrency && !fxDifferenceMain.isZero()) {
      throw new BankError("SETTLEMENT_UNBALANCED");
    }

    const ref = await nextRef(tx, "party-settlement");
    const settlement = await tx.partySettlement.create({
      data: {
        ref,
        fromPartyId: input.fromPartyId,
        fromCurrency: input.fromCurrency,
        fromDirection: input.fromDirection,
        fromAmount,
        toPartyId: input.toPartyId,
        toCurrency: input.toCurrency,
        toDirection: input.toDirection,
        toAmount,
        rate,
        fxDifferenceMain,
        valueDate,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    // The costing leg first, so an over-settlement aborts before anything is
    // credited — the same ordering as a cash transfer's OUT-before-IN.
    //
    // `allowNegative` stays off on BOTH legs. A settlement can never take a
    // position past zero: you cannot hand over more than the party owes you.
    // Only credit notes bypass this, and for a reason that does not apply here.
    const legs = [
      {
        counterpartyId: input.fromPartyId,
        currency: input.fromCurrency,
        direction: input.fromDirection,
        amountDelta: fromDelta,
        rateToMain: fromRate,
      },
      {
        counterpartyId: input.toPartyId,
        currency: input.toCurrency,
        direction: input.toDirection,
        amountDelta: toDelta,
        rateToMain: toRate,
      },
    ];
    for (const leg of legs) {
      await postCreditEntry(tx, {
        ...leg,
        type: "PARTY_SETTLEMENT",
        cashTxnId: null,
        sourceType: "SETTLEMENT",
        sourceId: settlement.id,
        valueDate,
        description: input.note ?? null,
        userId: user?.id ?? null,
      });
      if (leg.amountDelta.isNegative()) await closeInvoices(tx, settlement.id, leg);
    }

    await postSource(tx, "PARTY_SETTLEMENT", settlement.id, { createdById: user?.id ?? null });
    return settlement;
  });
}
