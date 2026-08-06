import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import {
  createAccount,
  listAccountOptions,
  listAccounts,
  updateAccount,
} from "@/modules/banking/service";
import { bankAccountInputSchema, accountFormToRaw } from "@/modules/banking/schema";
import { ACCOUNT_COLORS, accountOptionLabel } from "@/modules/banking/colors";

// ---------------------------------------------------------------------------
// The account recognition colour. It's a display aid, so what matters is that
// it round-trips, that it can be REMOVED again (the "no colour" radio posts an
// empty string, which must not read as "leave unchanged"), and that the filter
// actually narrows — a colour you can set but not find is worse than none.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

const listParams = { page: 1, pageSize: 50, q: undefined, sort: undefined };

describe("bank account colour", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("round-trips a colour through create", async () => {
    const created = await createAccount(account({ color: "BLUE" }));
    expect(created.color).toBe("BLUE");
  });

  it("defaults to no colour", async () => {
    const created = await createAccount(account());
    expect(created.color).toBeNull();
  });

  it("clears the colour when the form posts an empty value", async () => {
    const created = await createAccount(account({ color: "RED" }));

    // Exactly what the "no colour" radio submits.
    const form = new FormData();
    form.set("name", "حساب");
    form.set("type", "CASH");
    form.set("currency", "LYD");
    form.set("color", "");
    const parsed = bankAccountInputSchema.parse(accountFormToRaw(form));

    const updated = await updateAccount(created.id, parsed);
    expect(updated.color).toBeNull();
  });

  it("rejects a colour outside the palette", async () => {
    const form = new FormData();
    form.set("name", "حساب");
    form.set("type", "CASH");
    form.set("currency", "LYD");
    form.set("color", "CHARTREUSE");

    expect(bankAccountInputSchema.safeParse(accountFormToRaw(form)).success).toBe(false);
  });

  it("filters the list down to the selected colours", async () => {
    await createAccount(account({ name: "أحمر", color: "RED" }));
    await createAccount(account({ name: "أزرق", color: "BLUE" }));
    await createAccount(account({ name: "بلا لون" }));

    const red = await listAccounts({ ...listParams, color: ["RED"] });
    expect(red.total).toBe(1);
    expect(red.rows[0].name).toBe("أحمر");

    const both = await listAccounts({ ...listParams, color: ["RED", "BLUE"] });
    expect(both.total).toBe(2);

    // No colour selected must not hide the unpainted accounts.
    const all = await listAccounts({ ...listParams });
    expect(all.total).toBe(3);
  });

  it("carries the colour into the picker options", async () => {
    await createAccount(account({ name: "أخضر", color: "GREEN" }));
    const [option] = await listAccountOptions();
    expect(option.color).toBe("GREEN");
  });

  it("prefixes a picker label with the colour glyph, and omits it when unset", async () => {
    expect(accountOptionLabel({ name: "أخضر", currency: "LYD", color: "GREEN" })).toBe(
      "🟢 أخضر (LYD)",
    );
    expect(accountOptionLabel({ name: "حساب", currency: "LYD", color: null })).toBe(
      "حساب (LYD)",
    );
  });

  it("keeps every palette value storable", async () => {
    for (const color of ACCOUNT_COLORS) {
      const created = await createAccount(account({ name: color, color }));
      expect(created.color).toBe(color);
    }
    expect(await prisma.bankAccount.count()).toBe(ACCOUNT_COLORS.length);
  });
});
