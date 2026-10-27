import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser, useViewer } from "../helpers/auth";
import { dec, makeThirdParty } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { uploadAttachment } from "@/modules/attachments/service";
import {
  countAttachmentsAcross,
  countAttachmentsFor,
  listAttachmentsFor,
} from "@/modules/attachments/rollup";
import { createAccount, postCreditEntry, postTransaction } from "@/modules/banking/service";
import {
  getAccountDocuments,
  getPartyLedgerDocuments,
} from "@/modules/banking/document-rollup";
import { getPartyStatement } from "@/modules/third-parties/statement";

// ---------------------------------------------------------------------------
// The paper trail behind a ledger.
//
// Three claims are being made, and each fails silently if it is wrong:
//
//  1. A statement line says which bank account settled it, read through
//     `CreditEntry.cashTxnId`. The dangerous failure is the OPPOSITE of a
//     missing value: naming an account on a row where no cash moved. A حوالة
//     posts both legs with a null `cashTxnId` on purpose, and a settlement
//     column that invented a drawer for one would put a fabricated fact on a
//     document customers dispute.
//
//  2. A settled line's document may be filed against EITHER half of the pair —
//     the deposit slip against the cash transaction, the reconciliation against
//     the credit entry. The count and the rollup must merge both, or the
//     paperclip and the Documents tab disagree about the same row.
//
//  3. The rollup is one permission check standing in for many records. If it
//     ever stops enforcing, the third-party Documents tab becomes a side door
//     into banking for someone holding only `third-parties:read`.
// ---------------------------------------------------------------------------

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

function pdf(name: string): File {
  const bytes = new Uint8Array(PDF.length + 32);
  bytes.set(PDF, 0);
  return new File([bytes], name);
}

function attach(
  entityType: "AccountTransaction" | "CreditEntry",
  entityId: string,
  name: string,
) {
  return uploadAttachment({ entityType, entityId, caption: name }, pdf(name), null);
}

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe("settlement links on a statement", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("names the account and voucher that settled a line", async () => {
    const party = await makeThirdParty();
    const account = await createAccount({
      name: "الصندوق الرئيسي",
      nameEn: "Main Cash",
      type: "CASH",
      currency: "LYD",
      openingBalance: "10000",
      isDefault: false,
    });

    // The debt, then the cash that cleared it — the pair a manual receipt writes.
    await prisma.$transaction(async (tx) => {
      await postCreditEntry(tx, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "ACCRUED",
        amountDelta: dec(3000),
        valueDate: day("2026-08-01"),
        exchangeRate: dec(1),
      });
      const cash = await postTransaction(tx, {
        accountId: account.id,
        type: "MANUAL_IN",
        amountDelta: dec(1000),
        counterpartyId: party.id,
        sourceType: "MANUAL",
        valueDate: day("2026-08-05"),
      });
      await postCreditEntry(tx, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "SETTLEMENT",
        amountDelta: dec(-1000),
        cashTxnId: cash.id,
        valueDate: day("2026-08-05"),
        exchangeRate: dec(1),
      });
    });

    const statement = await getPartyStatement({ partyId: party.id });
    const lines = statement.blocks[0].lines;

    // The obligation itself moved no cash and must say so.
    expect(lines[0].type).toBe("ACCRUED");
    expect(lines[0].settledVia).toBeNull();

    expect(lines[1].type).toBe("SETTLEMENT");
    expect(lines[1].settledVia).toMatchObject({
      accountId: account.id,
      accountName: "الصندوق الرئيسي",
      accountNameEn: "Main Cash",
    });
    // The voucher number is what ties the row to the printed سند.
    expect(lines[1].settledVia?.ref).toBeTruthy();
  });

  it("leaves settledVia null on an entry with no cash leg", async () => {
    const party = await makeThirdParty();
    await prisma.$transaction((tx) =>
      postCreditEntry(tx, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "OPENING",
        amountDelta: dec(500),
        valueDate: day("2026-08-01"),
        exchangeRate: dec(1),
      }),
    );

    const statement = await getPartyStatement({ partyId: party.id });
    // An opening balance is a position carried in from before go-live. No cash
    // ever moved for it, and naming a drawer here would be an invention.
    expect(statement.blocks[0].lines[0].settledVia).toBeNull();
  });
});

describe("document counts across both halves of a settled pair", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("counts files on the cash leg AND on the credit entry as one line's paper", async () => {
    const party = await makeThirdParty();
    const account = await createAccount({
      name: "حساب جاري",
      type: "CURRENT",
      currency: "LYD",
      openingBalance: "10000",
      isDefault: false,
    });

    const { cashId, entryId } = await prisma.$transaction(async (tx) => {
      const cash = await postTransaction(tx, {
        accountId: account.id,
        type: "MANUAL_IN",
        amountDelta: dec(750),
        counterpartyId: party.id,
        sourceType: "MANUAL",
        valueDate: day("2026-08-10"),
      });
      const entry = await postCreditEntry(tx, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "OPENING",
        amountDelta: dec(750),
        cashTxnId: cash.id,
        valueDate: day("2026-08-10"),
        exchangeRate: dec(1),
      });
      return { cashId: cash.id, entryId: entry.id };
    });

    await attach("AccountTransaction", cashId, "deposit-slip.pdf");
    await attach("CreditEntry", entryId, "reconciliation.pdf");

    const counts = await countAttachmentsAcross([
      {
        key: entryId,
        sources: [
          { entityType: "CreditEntry", entityId: entryId },
          { entityType: "AccountTransaction", entityId: cashId },
        ],
      },
    ]);
    // One line, two files, filed in two different places.
    expect(counts.get(entryId)).toBe(2);

    // And the rollup groups them under that one line, not as two rows.
    const groups = await getPartyLedgerDocuments(party.id, "en", "gregorian");
    expect(groups).toHaveLength(1);
    expect(groups[0].anchorId).toBe(`entry-${entryId}`);
    expect(groups[0].files.map((f) => f.originalName).sort()).toEqual([
      "deposit-slip.pdf",
      "reconciliation.pdf",
    ]);
  });

  it("omits ids with no files rather than reporting them as zero", async () => {
    const counts = await countAttachmentsFor("AccountTransaction", ["nope"]);
    expect(counts.has("nope")).toBe(false);
  });

  it("short-circuits an empty batch without a permission check", async () => {
    // No viewer at all: an empty request has nothing to be permitted to see, and
    // throwing here would take down a page that simply has no rows yet.
    useViewer(null);
    await expect(listAttachmentsFor("AccountTransaction", [])).resolves.toEqual(new Map());
    await expect(countAttachmentsFor("CreditEntry", [])).resolves.toEqual(new Map());
  });
});

describe("the account documents rollup", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("returns only the transactions of the account asked for", async () => {
    const a = await createAccount({
      name: "أ",
      type: "CASH",
      currency: "LYD",
      openingBalance: "5000",
      isDefault: false,
    });
    const b = await createAccount({
      name: "ب",
      type: "CASH",
      currency: "LYD",
      openingBalance: "5000",
      isDefault: false,
    });

    const mine = await prisma.$transaction((tx) =>
      postTransaction(tx, {
        accountId: a.id,
        type: "ADJUSTMENT",
        amountDelta: dec(-20),
        sourceType: "MANUAL",
        valueDate: day("2026-08-02"),
      }),
    );
    const theirs = await prisma.$transaction((tx) =>
      postTransaction(tx, {
        accountId: b.id,
        type: "ADJUSTMENT",
        amountDelta: dec(-30),
        sourceType: "MANUAL",
        valueDate: day("2026-08-03"),
      }),
    );

    await attach("AccountTransaction", mine.id, "mine.pdf");
    await attach("AccountTransaction", theirs.id, "theirs.pdf");

    const groups = await getAccountDocuments(a.id, "en", "gregorian");
    expect(groups).toHaveLength(1);
    expect(groups[0].anchorId).toBe(`txn-${mine.id}`);
    expect(groups[0].files.map((f) => f.originalName)).toEqual(["mine.pdf"]);
  });

  it("is empty, not broken, for an account with no paperwork", async () => {
    const account = await createAccount({
      name: "فارغ",
      type: "CASH",
      currency: "LYD",
      openingBalance: "0",
      isDefault: false,
    });
    await expect(getAccountDocuments(account.id, "en", "gregorian")).resolves.toEqual([]);
  });
});

describe("the rollup's permission gate", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("refuses a viewer holding third-parties:read but not banking:read", async () => {
    await asSuperAdmin();
    const party = await makeThirdParty();
    const entry = await prisma.$transaction((tx) =>
      postCreditEntry(tx, {
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
        type: "OPENING",
        amountDelta: dec(100),
        valueDate: day("2026-08-01"),
        exchangeRate: dec(1),
      }),
    );
    await attach("CreditEntry", entry.id, "secret.pdf");

    // The exact seat the third-party Documents tab must not become a side door
    // for: entitled to the party, not to its ledger.
    await asUser(["third-parties:read"]);
    await expect(getPartyLedgerDocuments(party.id, "en", "gregorian")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(listAttachmentsFor("CreditEntry", [entry.id])).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
