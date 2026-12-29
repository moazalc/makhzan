import "server-only";
import { NextResponse } from "next/server";
import type { Currency } from "@/lib/generated/prisma/enums";
import { command, type CommandCtx } from "@/lib/command";
import { diff } from "@/lib/audit";
import { ensureChart } from "@/lib/ledger/accounts";
import { typedRate } from "@/lib/measure";
import { getSettings } from "@/modules/settings/service";
import { changeMainCurrency } from "@/modules/settings/main-currency";
import type { SetupInput } from "./schema";

// ---------------------------------------------------------------------------
// First-run setup. A new company meets it once, at the first login, before the
// app: until AppSettings.setupCompletedAt is set, the app and print layouts send
// everyone to /setup and the API routes that carry business data refuse.
// ---------------------------------------------------------------------------

export class SetupError extends Error {
  constructor(public readonly code: "ALREADY_DONE") {
    super(code);
    this.name = "SetupError";
  }
}

/** For a route handler: the refusal while the company is not set up, else null. */
export async function refuseBeforeSetup(): Promise<NextResponse | null> {
  if ((await getSettings()).setupComplete) return null;
  return NextResponse.json({ error: "SETUP_REQUIRED" }, { status: 409 });
}

async function writeRates(ctx: CommandCtx, others: SetupInput["others"]) {
  const effectiveFrom = new Date();
  await ctx.tx.currencyRate.createMany({
    data: others.flatMap((o) => {
      const row = { currency: o.currency, effectiveFrom, userId: ctx.user.id };
      return [
        { ...row, type: "CASH" as const, rateToMain: typedRate(o) },
        ...(o.bankRate ? [{ ...row, type: "BANK" as const, rateToMain: typedRate({ rate: o.bankRate, per: o.per }) }] : []),
      ];
    }),
  });
}

const completeSetupCmd = command({
  permission: "settings:manage",
  audit: { action: "setup.complete", entityType: "AppSettings" },
  async handler(ctx, input: SetupInput) {
    const { tx } = ctx;
    await tx.appSettings.upsert({ where: { id: "app" }, update: {}, create: { id: "app" } });
    // The claim comes first and locks the row: of two people finishing together, one wins.
    const claimed = await tx.appSettings.updateMany({
      where: { id: "app", setupCompletedAt: null },
      data: { setupCompletedAt: new Date() },
    });
    if (claimed.count === 0) throw new SetupError("ALREADY_DONE");

    const before = await tx.appSettings.findUniqueOrThrow({ where: { id: "app" } });
    const others: Currency[] = input.others.map((o) => o.currency);
    await changeMainCurrency(tx, before.mainCurrency, input.mainCurrency);
    const after = await tx.appSettings.update({
      where: { id: "app" },
      data: {
        mainCurrency: input.mainCurrency,
        otherCurrencies: others,
        timezone: input.timezone,
        weekStartDay: input.weekStartDay,
        defaultCalendar: input.calendar,
      },
    });
    await writeRates(ctx, input.others);
    // The books are kept from the first day: without them exchange gain or loss
    // has nowhere to be recorded.
    if (after.journalMode === "OFF") {
      await ensureChart(tx);
      await tx.appSettings.update({ where: { id: "app" }, data: { journalMode: "SHADOW" } });
    }

    const names = { name: input.name, nameAr: input.nameAr || null };
    await tx.organization.upsert({ where: { id: "org" }, update: names, create: { id: "org", ...names } });

    ctx.audit({ entityId: after.id, entityRef: input.name, ...(diff(before, after) ?? {}) });
    ctx.emit({ type: "settings.updated", entityType: "AppSettings", entityId: after.id });
  },
});

export function completeSetup(input: SetupInput) {
  return completeSetupCmd(input);
}
