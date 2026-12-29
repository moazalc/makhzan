import { beforeEach, describe, expect, it } from "vitest";
import { perMain } from "../helpers/rates";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { rateOn } from "@/lib/fx";
import { postManualTransaction } from "@/modules/banking/manual";
import { createAccount, createTransfer, getVoucherForPrint, reverseTransfer } from "@/modules/banking/service";

// Two rates by name, cash and bank. Cash is the default everywhere; a movement
// remembers which of the two it used, or neither when the rate was typed.

let dinars = "";
let dollars = "";

beforeEach(async () => {
  seen = [];
  await resetDb();
  await asSuperAdmin();
  await prisma.currencyRate.deleteMany({ where: { currency: "LYD" } });
  const effectiveFrom = new Date("2020-01-01");
  await prisma.currencyRate.createMany({
    data: [
      { currency: "LYD", type: "CASH", rateToMain: perMain("7"), effectiveFrom },
      // Newer, and still not the default.
      { currency: "LYD", type: "BANK", rateToMain: perMain("7.5"), effectiveFrom: new Date("2021-01-01") },
    ],
  });
  dinars = (await createAccount({ name: "LYD", type: "CASH", currency: "LYD", isDefault: false })).id;
  dollars = (await createAccount({ name: "USD", type: "CASH", currency: "USD", isDefault: false, openingBalance: "1000" })).id;
});

// The dinar row added since the last look.
let seen: string[] = [];
const last = async () => {
  const added = await prisma.accountTransaction.findMany({ where: { accountId: dinars, id: { notIn: seen } } });
  expect(added).toHaveLength(1);
  seen.push(added[0]!.id);
  return added[0]!;
};
const putIn = (rate?: string) =>
  postManualTransaction({ kind: "OWNER_IN", accountId: dinars, amount: "750", ...(rate && { rate: String(perMain(rate)) }) });

describe("cash and bank rates", () => {
  it("cash is the rate when nobody picks one", async () => {
    expect((await rateOn("LYD", new Date())).toString()).toBe(perMain("7").toString());
    await putIn();
    expect((await last()).rateType).toBe("CASH");
  });

  it("a movement names the rate it used, and a typed one names neither", async () => {
    await putIn("7.5");
    const bank = await last();
    expect([bank.rateType, bank.amountDeltaMain!.toString()]).toEqual(["BANK", "100"]);
    await putIn("7.25");
    expect((await last()).rateType).toBeNull();
    expect((await getVoucherForPrint(bank.id))!.voucher.main).toMatchObject({ amount: "100", rateType: "BANK" });
  });

  it("an exchange names it from its two amounts, and its undo names the same", async () => {
    const t = await createTransfer({ fromAccountId: dollars, toAccountId: dinars, fromAmount: "100", toAmount: "750" });
    expect((await last()).rateType).toBe("BANK");
    await reverseTransfer(t.id);
    const undo = await last();
    expect([undo.amountDelta.toString(), undo.rateType]).toEqual(["-750", "BANK"]);
  });
});
