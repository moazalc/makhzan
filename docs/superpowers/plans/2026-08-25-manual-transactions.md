# Manual Transactions Implementation Plan (Phase 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the user an honest, permissioned way to *add* a ledger row by hand — a starting balance, a receipt, a payment, or a marked adjustment — and to undo a mistyped one with a reversing row, without ever editing or deleting history.

**Architecture:** A new file `modules/banking/manual.ts` owns the whole feature. It contains **no new posting logic and no new balance arithmetic** — it branches on a required `kind` discriminator, opens one `prisma.$transaction`, and calls the existing `postTransaction` / `postCreditEntry` choke points. Reversal links live on the ledger rows themselves (`reversalOfId @unique` on `AccountTransaction` and `CreditEntry`) rather than on a header document, because a manual entry has no header; the cash/credit pair is already discoverable through `CreditEntry.cashTxnId`.

**Tech Stack:** Next.js 16 (App Router, Server Components + Server Actions), Prisma 7 (`lib/generated/prisma/client`), PostgreSQL, zod 4, Vitest 3 (integration tests against a real database), Tailwind 4, Base UI dialogs.

**Spec:** `docs/superpowers/specs/2026-08-25-manual-transactions-design.md` — §4, §5, §6.

## Global Constraints

- **Prerequisite (D7):** `docs/superpowers/plans/2026-08-25-running-balance.md` (Phase 1) must be merged first. This plan assumes `LedgerRow`, `runningBalance`, and `TXN_SORTABLE = ["valueDate"]` already exist.
- **The governing principle:** *You can always add. You can never change.* No edit, no delete, ever (D6, §5).
- **D1:** Every manual row declares **what kind of thing it is**. A required discriminator, never a free-form amount.
- **D2:** A manual receipt/payment naming a counterparty posts the cash leg **and** the credit leg atomically. The two sides can never be typed independently.
- **D3:** Manual settlement may not consume invoice-backed debt (§4.4). The form is a courtesy; the service is the rule.
- **D4:** Third-party opening balances are a new `OPENING` `CreditEntry`, **not** a new column.
- **D5:** Adjustments are excluded from profit and expense reporting and are visibly marked in the ledger.
- **D8:** The reversal link lives on the ledger rows, not on a new header document.
- **D9:** A reversing row keeps the original's `type`, so reporting filters net the pair without knowing reversals exist. This diverges from `reverseLoan` deliberately (§4.9.7).
- **D10:** A reversal is dated **today** by default and never before the original.
- **`AccountTxnType`:** reuse the existing `OPENING` for a hand-typed starting balance. Do **not** add a second opening type (§4.2). `MANUAL_IN`/`MANUAL_OUT` are added for the receipt/payment cash legs, which have no existing value — see the note in Task 4.
- All four manual kinds post `sourceType: "MANUAL"`.
- Two permissions, so the everyday one can be delegated and the dangerous one cannot: `banking:manual-entry` (starting balance, received from, paid to) and `banking:adjust` (adjustments only).
- Money is `Decimal(16,2)`; never convert a money value to `number` for arithmetic. Use `Prisma.Decimal`.
- Arabic is the **primary** UI language, English secondary. Every new string goes in both `lib/i18n/dictionaries/en.ts` and `lib/i18n/dictionaries/ar.ts`, at the same key path.
- Validation errors are short CODE strings that the UI maps through `dict.banking.errors`.
- Tests are integration tests against a real PostgreSQL database, run serially. `resetDb()` in `beforeEach`.
- Test command: `pnpm vitest run <path>`. Full suite: `pnpm test`. Lint: `pnpm lint`. Type check: `pnpm exec tsc --noEmit`.
- **Out of scope (§5, §6):** no editing a row, no deleting a row, no closed-period logic, no bulk CSV import.

---

## File Structure

| File | Responsibility |
|---|---|
| `prisma/schema/banking.prisma` *(modify)* | `CreditEntryType += OPENING`; `AccountTxnType += MANUAL_IN, MANUAL_OUT`; `reversalOfId` self-relations on `AccountTransaction` and `CreditEntry`. |
| `prisma/migrations/<ts>_manual_transactions/` *(new)* | The single migration for the above. |
| `lib/rbac/permissions.ts` *(modify)* | `banking:manual-entry`, `banking:adjust`. |
| `modules/banking/manual.ts` *(new)* | The whole service: settleable-amount query, `postManualTransaction`, `postPartyOpeningBalance`, `reverseManualTransaction`, `reverseCreditEntry`. `service.ts` is already 2,093 lines; this is a coherent unit with its own boundary. |
| `modules/banking/schema.ts` *(modify)* | Zod discriminated union on `kind`, party-opening schema, reversal schema, and their `formToRaw` helpers. |
| `modules/banking/service.ts` *(modify)* | New `BankError` codes; `txnInclude` gains the reversal relations; `getCashFlowThisMonth` excludes `ADJUSTMENT`. |
| `modules/banking/actions.ts` *(modify)* | Four server actions. |
| `modules/banking/transaction-columns.tsx` *(modify)* | Manual marker, reversed/reversal marking, the reverse action in the row. |
| `modules/banking/components/manual-txn-dialog.tsx` *(new)* | The four-kind dialog on the account page. |
| `modules/banking/components/party-opening-dialog.tsx` *(new)* | "Set opening balance" on the third-party page. |
| `modules/banking/components/txn-reverse-button.tsx` *(new)* | The in-row reversal control. |
| `app/(app)/banking/[id]/page.tsx` *(modify)* | Mount the manual dialog; pass reversal permission to the columns. |
| `app/(app)/third-parties/[id]/page.tsx` *(modify)* | Mount the party-opening dialog. |
| `lib/i18n/dictionaries/{en,ar}.ts` *(modify)* | Labels and error strings. |
| `tests/banking/manual.test.ts` *(new)* | Spec §4.10 tests 1–9. |
| `tests/banking/manual-reversal.test.ts` *(new)* | Spec §4.10 tests 10–19. |

---

## Task 1: Schema, migration and permissions

**Files:**
- Modify: `prisma/schema/banking.prisma` (`enum CreditEntryType`, `model AccountTransaction`, `model CreditEntry`)
- Modify: `lib/rbac/permissions.ts` (after `"banking:settle"`)
- Create: `prisma/migrations/<timestamp>_manual_transactions/migration.sql` (generated)

**Interfaces:**
- Produces (for every later task): `CreditEntryType.OPENING`; `AccountTransaction.reversalOfId / reversalOf / reversedBy`; `CreditEntry.reversalOfId / reversalOf / reversedBy`; `PermissionKey` values `"banking:manual-entry"` and `"banking:adjust"`.

- [ ] **Step 1: Add the two enum values**

In `prisma/schema/banking.prisma`, in `enum CreditEntryType`, add as the **first** member:

```prisma
enum CreditEntryType {
  OPENING // رصيد أول المدة — a starting position carried in from before go-live
  LOAN_GIVEN // principal I lent → RECEIVABLE up
```

Leave the rest of the enum untouched. (Postgres appends the new label; the position in the Prisma file is documentation, not storage order.)

Then in `enum AccountTxnType`, immediately after `ADJUSTMENT`, add:

```prisma
  MANUAL_IN // hand-recorded receipt from a counterparty, no document behind it
  MANUAL_OUT // hand-recorded payment to a counterparty, no document behind it
```

Note that `AccountTxnType.OPENING` is deliberately **reused** for a hand-typed starting balance rather than split (§4.2): a starting balance typed by hand and one typed into the create-account form are the same fact, and splitting them would fork every reporting filter that already excludes `OPENING`. `MANUAL_IN`/`MANUAL_OUT` are the opposite case — a fact with no existing value, and one that must flow through reporting normally. See the note in Task 4.

- [ ] **Step 2: Add the reversal self-relation to `AccountTransaction`**

In `model AccountTransaction`, immediately after the `transferId` / `transfer` pair, add:

```prisma
  // A reversal is a NEW row that undoes an earlier one. The pointer lives on the
  // new row; the original is never touched, so the ledger stays append-only and
  // "has this been reversed?" is answered by the back-relation rather than by a
  // mutated flag. @unique is what blocks reversing the same row twice, exactly
  // as it does on AccountTransfer.
  //
  // The link lives here rather than on a header document because a manual entry
  // has no header — it is one AccountTransaction, sometimes paired with one
  // CreditEntry via CreditEntry.cashTxnId.
  reversalOfId String?             @unique
  reversalOf   AccountTransaction? @relation("TxnReversal", fields: [reversalOfId], references: [id], onDelete: SetNull)
  reversedBy   AccountTransaction? @relation("TxnReversal")
```

- [ ] **Step 3: Add the reversal self-relation to `CreditEntry`**

In `model CreditEntry`, immediately after the `cashTxnId` / `cashTxn` pair, add:

```prisma
  // Same contract as AccountTransaction.reversalOfId. An entry carrying a
  // cashTxnId is never reversed on its own — reversing one leg would desync the
  // two ledgers; the cash row's reversal takes the credit leg with it. Only a
  // standalone party OPENING entry is directly reversible.
  reversalOfId String?      @unique
  reversalOf   CreditEntry? @relation("CreditReversal", fields: [reversalOfId], references: [id], onDelete: SetNull)
  reversedBy   CreditEntry? @relation("CreditReversal")
```

- [ ] **Step 3b: Add the new transaction-type labels to both dictionaries**

`banking.txnType` is a total map over `AccountTxnType`, so it will not compile without these. In `lib/i18n/dictionaries/en.ts`, after `ADJUSTMENT: "Adjustment",`:

```ts
      MANUAL_IN: "Manual receipt",
      MANUAL_OUT: "Manual payment",
```

and at the same key path in `lib/i18n/dictionaries/ar.ts`:

```ts
      MANUAL_IN: "قبض يدوي",
      MANUAL_OUT: "صرف يدوي",
```

- [ ] **Step 4: Add the two permission keys**

In `lib/rbac/permissions.ts`, immediately after the `"banking:settle"` entry, add:

```ts
  // Manual ledger entry, split in two so the everyday one can be delegated and
  // the dangerous one cannot. Starting balances and hand-typed receipts/payments
  // record money that really moved; an adjustment asserts a number with no
  // document behind it and is excluded from reporting (spec §4.6).
  "banking:manual-entry": "Add a starting balance or a manual receipt/payment",
  "banking:adjust": "Post a manual balance adjustment (تسوية)",
```

- [ ] **Step 5: Generate the migration and the client**

```bash
pnpm prisma migrate dev --name manual_transactions
```

Expected: a new directory under `prisma/migrations/` whose `migration.sql` contains `ALTER TYPE "CreditEntryType" ADD VALUE 'OPENING'`, two `ADD COLUMN "reversalOfId"`, two unique indexes, and two self-referencing foreign keys. The Prisma client regenerates into `lib/generated/prisma/`.

- [ ] **Step 6: Sync the permission catalog and verify**

```bash
pnpm db:seed:rbac && pnpm prisma validate && pnpm exec tsc --noEmit
```

Expected: the seed reports a permission count two higher than before; the schema validates; no type errors.

- [ ] **Step 7: Commit**

```bash
git add prisma lib/rbac/permissions.ts lib/generated && git commit -m "feat(banking): schema and permissions for manual ledger entries and reversals"
```

---

## Task 2: The invoice-backed debt guard (§4.4)

**The most important rule in Phase 2.** Invoices track their own `paidAmount` through `PaymentAllocation` rows. A `CreditEntry` settlement moves the *party's* balance and touches no invoice. An unguarded "received 8,000 from customer X" would zero X's balance while leaving three invoices reading UNPAID forever — the precise drift this feature exists to prevent.

**Files:**
- Create: `modules/banking/manual.ts`
- Test: `tests/banking/manual.test.ts`

**Interfaces:**
- Consumes: `prisma`, `enforce`, `Prisma`, `Currency`, `CreditDirection`, `InvoiceDirection`.
- Produces:

```ts
export type SettleableInvoice = {
  id: string;
  /** The permanent number when validated, else the internal draft handle. */
  label: string;
  remaining: Prisma.Decimal;
};

export type SettleableAmount = {
  outstanding: Prisma.Decimal;
  invoiceBacked: Prisma.Decimal;
  /** outstanding − invoiceBacked, floored at zero. What may be settled by hand. */
  settleable: Prisma.Decimal;
  invoices: SettleableInvoice[];
};

export async function getSettleableAmount(params: {
  counterpartyId: string;
  currency: Currency;
  direction: CreditDirection;
}): Promise<SettleableAmount>;
```

- [ ] **Step 1: Write the failing test**

Create `tests/banking/manual.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { getSettleableAmount } from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// Manual ledger entries (spec §4). Every row here is one a human typed, so the
// invariants under test are about what the system REFUSES to let them assert.
// ---------------------------------------------------------------------------

async function makeParty(name = "طرف") {
  const count = await prisma.thirdParty.count();
  return prisma.thirdParty.create({
    data: { code: `T${String(count + 1).padStart(4, "0")}`, name, isCustomer: true },
  });
}

describe("manual transactions", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  describe("invoice-backed debt guard", () => {
    it("treats debt with no open invoice behind it as fully settleable", async () => {
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.outstanding.equals(dec(5000))).toBe(true);
      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(5000))).toBe(true);
      expect(result.invoices).toEqual([]);
    });

    it("subtracts the unpaid remainder of open invoices and names them", async () => {
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(5000),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0001",
          number: "INV-2026-0001",
          direction: "SALE",
          type: "INVOICE",
          status: "PARTIALLY_PAID",
          customerId: party.id,
          currency: "LYD",
          total: dec(3000),
          paidAmount: dec(800),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(2200))).toBe(true);
      expect(result.settleable.equals(dec(2800))).toBe(true);
      expect(result.invoices).toHaveLength(1);
      expect(result.invoices[0].label).toBe("INV-2026-0001");
      expect(result.invoices[0].remaining.equals(dec(2200))).toBe(true);
    });

    it("ignores a PAID invoice and a DRAFT one", async () => {
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(1000),
        },
      });
      await prisma.invoice.createMany({
        data: [
          {
            ref: "SI0002", direction: "SALE", type: "INVOICE", status: "PAID",
            customerId: party.id, currency: "LYD", total: dec(500), paidAmount: dec(500),
          },
          {
            ref: "SI0003", direction: "SALE", type: "INVOICE", status: "DRAFT",
            customerId: party.id, currency: "LYD", total: dec(400), paidAmount: dec(0),
          },
        ],
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.invoiceBacked.equals(dec(0))).toBe(true);
      expect(result.settleable.equals(dec(1000))).toBe(true);
    });

    it("never reports a negative settleable amount", async () => {
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id,
          currency: "LYD",
          direction: "RECEIVABLE",
          balance: dec(100),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0004", direction: "SALE", type: "INVOICE", status: "VALIDATED",
          customerId: party.id, currency: "LYD", total: dec(900), paidAmount: dec(0),
        },
      });

      const result = await getSettleableAmount({
        counterpartyId: party.id,
        currency: "LYD",
        direction: "RECEIVABLE",
      });

      expect(result.settleable.equals(dec(0))).toBe(true);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm vitest run tests/banking/manual.test.ts
```

Expected: FAIL — `Failed to resolve import "@/modules/banking/manual"`.

- [ ] **Step 3: Write the implementation**

Create `modules/banking/manual.ts`:

```ts
import "server-only";
import {
  Prisma,
  type CreditDirection,
  type Currency,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Manual ledger entries (spec §4).
//
// The ledger is otherwise strictly document-driven: every AccountTransaction is
// posted by an invoice, expense, transfer, payslip or loan. This file is the one
// place a human writes one directly — and the governing rule is that they may
// always ADD and never CHANGE. Blocking additions does not produce integrity, it
// produces fabricated documents: a user who needs a balance corrected and has no
// honest mechanism will invent a dishonest one. A row reading "adjustment: cash
// count short 20" is strictly better than a fictional expense.
//
// This file COORDINATES. It contains no new posting logic and no new balance
// arithmetic — every write goes through postTransaction / postCreditEntry, the
// same choke points every other module uses.
// ---------------------------------------------------------------------------

const ZERO = new Prisma.Decimal(0);

// --- §4.4 The invoice-backed debt guard -------------------------------------

export type SettleableInvoice = {
  id: string;
  /** The permanent number once validated; the internal draft handle otherwise. */
  label: string;
  remaining: Prisma.Decimal;
};

export type SettleableAmount = {
  outstanding: Prisma.Decimal;
  invoiceBacked: Prisma.Decimal;
  /** outstanding − invoiceBacked, floored at zero: the manually settleable part. */
  settleable: Prisma.Decimal;
  invoices: SettleableInvoice[];
};

/**
 * How much of a party's obligation may be settled BY HAND.
 *
 * Invoices track their own `paidAmount` through PaymentAllocation rows, and a
 * CreditEntry settlement moves the party's balance without touching any invoice.
 * So a manual settlement that consumed invoice-backed debt would zero the
 * party's balance while leaving the invoices UNPAID forever. Only the remainder
 * — debt with no open invoice behind it — is manually settleable; the rest must
 * be recorded as an invoice payment so the invoice closes too.
 *
 * A SALE invoice backs a RECEIVABLE, a PURCHASE invoice backs a PAYABLE — the
 * same mapping `validateInvoice` uses when it posts the ACCRUED entry. Credit
 * notes are excluded: they REDUCE an obligation and are already reflected in the
 * CreditBalance this reads.
 */
export async function getSettleableAmount(params: {
  counterpartyId: string;
  currency: Currency;
  direction: CreditDirection;
}): Promise<SettleableAmount> {
  await enforce("banking:read");

  const balance = await prisma.creditBalance.findUnique({
    where: {
      counterpartyId_currency_direction: {
        counterpartyId: params.counterpartyId,
        currency: params.currency,
        direction: params.direction,
      },
    },
    select: { balance: true },
  });
  const outstanding = balance?.balance ?? ZERO;

  const open = await prisma.invoice.findMany({
    where: {
      customerId: params.counterpartyId,
      currency: params.currency,
      type: "INVOICE",
      direction: params.direction === "RECEIVABLE" ? "SALE" : "PURCHASE",
      status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
    },
    select: { id: true, ref: true, number: true, total: true, paidAmount: true },
    orderBy: { date: "asc" },
  });

  const invoices: SettleableInvoice[] = [];
  let invoiceBacked = ZERO;
  for (const invoice of open) {
    const remaining = invoice.total.minus(invoice.paidAmount);
    if (remaining.lessThanOrEqualTo(0)) continue;
    invoiceBacked = invoiceBacked.plus(remaining);
    invoices.push({ id: invoice.id, label: invoice.number ?? invoice.ref, remaining });
  }

  // Floored at zero: an obligation smaller than its open invoices is a real
  // state (a credit note, an overpayment), and it means nothing is manually
  // settleable — not that a negative amount is.
  const gap = outstanding.minus(invoiceBacked);
  const settleable = gap.lessThan(0) ? ZERO : gap;

  return { outstanding, invoiceBacked, settleable, invoices };
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pnpm vitest run tests/banking/manual.test.ts
```

Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add modules/banking/manual.ts tests/banking/manual.test.ts && git commit -m "feat(banking): compute how much party debt is settleable by hand"
```

---

## Task 3: Error codes and the zod discriminated union

**Files:**
- Modify: `modules/banking/service.ts:40-72` (the `BankError` code union)
- Modify: `modules/banking/schema.ts` (append a new section at the end)

**Interfaces:**
- Produces:
  - New `BankError` codes: `"TXN_NOT_FOUND" | "ENTRY_NOT_FOUND" | "OPENING_EXISTS" | "OPENING_TOO_LATE" | "INVOICE_BACKED" | "NOT_MANUAL" | "IS_REVERSAL" | "REVERSE_VIA_CASH" | "REVERSAL_BEFORE_ORIGINAL"`
  - `manualTxnInputSchema`, `type ManualTxnInput`, `manualTxnFormToRaw(formData): unknown`
  - `partyOpeningInputSchema`, `type PartyOpeningInput`, `partyOpeningFormToRaw(formData): unknown`
  - `reversalInputSchema`, `type ReversalInput`, `reversalFormToRaw(formData): unknown`

- [ ] **Step 1: Add the error codes**

In `modules/banking/service.ts`, inside the `BankError` constructor's code union, after the `"SETTLEMENT_UNBALANCED"` line, add:

```ts
      // --- manual ledger entries (manual.ts) ---
      | "TXN_NOT_FOUND"
      | "ENTRY_NOT_FOUND"
      | "OPENING_EXISTS"
      | "OPENING_TOO_LATE"
      | "INVOICE_BACKED"
      | "NOT_MANUAL"
      | "IS_REVERSAL"
      | "REVERSE_VIA_CASH"
      | "REVERSAL_BEFORE_ORIGINAL",
```

(remove the trailing comma from `"SETTLEMENT_UNBALANCED"`'s line only if it already ends the union — it currently does, so change `| "SETTLEMENT_UNBALANCED",` to `| "SETTLEMENT_UNBALANCED"` and let the new block carry the final comma.)

- [ ] **Step 2: Add the schemas**

Append to the end of `modules/banking/schema.ts`:

```ts
// --- Manual ledger entries (spec §4) ----------------------------------------
//
// The first field is a REQUIRED discriminator and the rest of the form follows
// from it. That is the whole design: a manual row must declare what kind of
// thing it is, so nothing arrives as a free-form amount that reporting then has
// to guess about.
//
// `amount` is always a positive magnitude and the SIGN comes from a separate
// select, because the shared `money` helper rejects negatives and because
// "money out, 500" is a safer thing to type than "-500".

const manualSign = z.enum(["in", "out"], { message: "REQUIRED" });

const manualBase = {
  accountId: z.string().min(1, { message: "REQUIRED" }),
  amount: money,
  date: text.optional(),
  note: text.optional(),
};

export const manualTxnInputSchema = z.discriminatedUnion("kind", [
  // رصيد أول المدة. Must be dated on or before the account's earliest row, and
  // there may be only one live one per account — both enforced against the
  // LEDGER in manual.ts, not here: the form cannot see other rows.
  z.object({ kind: z.literal("OPENING"), sign: manualSign, ...manualBase }),
  // Money in, settling a RECEIVABLE. The credit leg is posted atomically with
  // the cash leg — the two sides can never be typed independently.
  z.object({
    kind: z.literal("RECEIVE"),
    counterpartyId: z.string().min(1, { message: "REQUIRED" }),
    ...manualBase,
  }),
  // Money out, settling a PAYABLE.
  z.object({
    kind: z.literal("PAY"),
    counterpartyId: z.string().min(1, { message: "REQUIRED" }),
    ...manualBase,
  }),
  // تسوية. A reason is required and non-blank: it is the row's entire audit
  // value, and an adjustment is excluded from reporting precisely because it is
  // an assertion rather than a document.
  z.object({
    kind: z.literal("ADJUSTMENT"),
    sign: manualSign,
    reason: z.string().trim().min(1, { message: "REQUIRED" }),
    ...manualBase,
  }),
]);
export type ManualTxnInput = z.infer<typeof manualTxnInputSchema>;

export function manualTxnFormToRaw(formData: FormData) {
  return {
    kind: formData.get("kind"),
    accountId: formData.get("accountId"),
    counterpartyId: formData.get("counterpartyId"),
    sign: formData.get("sign"),
    amount: formData.get("amount"),
    reason: formData.get("reason"),
    date: formData.get("date"),
    note: formData.get("note"),
  };
}

// A party's starting position. No cash moves, so it has no business on a bank
// account screen — it lives on the third-party page and posts one CreditEntry.
export const partyOpeningInputSchema = z.object({
  counterpartyId: z.string().min(1, { message: "REQUIRED" }),
  currency,
  direction,
  amount: money,
  date: text.optional(),
  note: text.optional(),
});
export type PartyOpeningInput = z.infer<typeof partyOpeningInputSchema>;

export function partyOpeningFormToRaw(formData: FormData) {
  return {
    counterpartyId: formData.get("counterpartyId"),
    currency: formData.get("currency"),
    direction: formData.get("direction"),
    amount: formData.get("amount"),
    date: formData.get("date"),
    note: formData.get("note"),
  };
}

// Undoing a manual row. The reason is the reversal's entire audit value; the
// date defaults to today and may never precede the original (spec §4.9.6).
export const reversalInputSchema = z.object({
  reason: z.string().trim().min(1, { message: "REQUIRED" }),
  date: text.optional(),
});
export type ReversalInput = z.infer<typeof reversalInputSchema>;

export function reversalFormToRaw(formData: FormData) {
  return { reason: formData.get("reason"), date: formData.get("date") };
}
```

- [ ] **Step 3: Verify it type-checks**

```bash
pnpm exec tsc --noEmit
```

Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add modules/banking/service.ts modules/banking/schema.ts && git commit -m "feat(banking): validation and error codes for manual ledger entries"
```

---

## Task 4: `postManualTransaction` — the four kinds

**Files:**
- Modify: `modules/banking/manual.ts`
- Test: `tests/banking/manual.test.ts`

**Interfaces:**
- Consumes: `getSettleableAmount` (Task 2), `manualTxnInputSchema`/`ManualTxnInput` (Task 3), `postTransaction`, `postCreditEntry`, `BankError` from `./service`, `getCurrentUser`, `enforce`.
- Produces: `postManualTransaction(input: ManualTxnInput): Promise<AccountTransaction>`

| Kind | Cash leg | Credit leg | Rules |
|---|---|---|---|
| `OPENING` | `OPENING`, signed | — | On or before the account's earliest row. One live one per account. `allowNegative: true`. Permission `banking:manual-entry`. |
| `RECEIVE` | `MANUAL_IN`, money in | `SETTLEMENT`, reduces a `RECEIVABLE` | Counterparty required. Capped by §4.4. Permission `banking:manual-entry`. |
| `PAY` | `MANUAL_OUT`, money out | `SETTLEMENT`, reduces a `PAYABLE` | Counterparty required. Capped by §4.4. Permission `banking:manual-entry`. |
| `ADJUSTMENT` | `ADJUSTMENT`, signed | — | Reason required. Permission `banking:adjust`. |

**On the cash type for `RECEIVE` / `PAY` — an addition to the spec, flagged for its author.** §4.1 leaves the cash leg's `AccountTxnType` implicit for these two, and no existing value fits: `INVOICE_PAYMENT_IN`/`OUT` claim an invoice, `ADVANCE_IN`/`OUT` are payroll, `LOAN_IN`/`OUT` are loans, and `ADJUSTMENT` is excluded from reporting by §4.7 — which would hide real cash movements from cash flow. So Task 1 adds `MANUAL_IN` and `MANUAL_OUT`.

This does not contradict §4.2. That decision says to reuse the existing `OPENING` rather than fork every reporting filter *that already excludes `OPENING`* — an equivalent value existed. Here none does, and a genuinely new, deliberately *unexcluded* enum value flows through every existing `where` clause correctly with no changes at all, which is exactly the property §4.2 was protecting.

- [ ] **Step 1: Write the failing tests**

Append a new `describe` inside `describe("manual transactions", ...)` in `tests/banking/manual.test.ts`. Add these imports at the top of the file:

```ts
import { ForbiddenError } from "@/lib/rbac/enforce";
import { asUser } from "../helpers/auth";
import { BankError, createAccount, postTransaction } from "@/modules/banking/service";
import { getSettleableAmount, postManualTransaction } from "@/modules/banking/manual";

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});
```

```ts
  describe("postManualTransaction", () => {
    it("posts a starting balance as one OPENING row and nothing else", async () => {
      const acc = await createAccount(account());

      await postManualTransaction({
        kind: "OPENING", accountId: acc.id, sign: "in", amount: "1200",
      });

      const rows = await prisma.accountTransaction.findMany({ where: { accountId: acc.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].type).toBe("OPENING");
      expect(rows[0].sourceType).toBe("MANUAL");
      expect(rows[0].amountDelta.equals(dec(1200))).toBe(true);
      expect(await prisma.creditEntry.count()).toBe(0);
    });

    it("allows a negative starting balance", async () => {
      const acc = await createAccount(account());
      await postManualTransaction({
        kind: "OPENING", accountId: acc.id, sign: "out", amount: "300",
      });
      const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(row.balance.equals(dec(-300))).toBe(true);
    });

    it("rejects a second starting balance on the same account", async () => {
      const acc = await createAccount(account({ openingBalance: "100" }));
      await expect(
        postManualTransaction({ kind: "OPENING", accountId: acc.id, sign: "in", amount: "50" }),
      ).rejects.toThrow(BankError);
    });

    it("rejects a starting balance dated after an existing row", async () => {
      const acc = await createAccount(account());
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: acc.id, type: "ADJUSTMENT", amountDelta: dec(10),
          valueDate: new Date("2026-01-10"), allowNegative: true,
        }),
      );
      await expect(
        postManualTransaction({
          kind: "OPENING", accountId: acc.id, sign: "in", amount: "50",
          date: "2026-02-01",
        }),
      ).rejects.toThrow(BankError);
    });

    it("posts a receipt's cash and credit legs atomically and links them", async () => {
      const acc = await createAccount(account());
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id, currency: "LYD",
          direction: "RECEIVABLE", balance: dec(2000),
        },
      });

      const txn = await postManualTransaction({
        kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
      });

      expect(txn.type).toBe("MANUAL_IN");
      expect(txn.amountDelta.equals(dec(800))).toBe(true);
      const entries = await prisma.creditEntry.findMany({ where: { cashTxnId: txn.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0].type).toBe("SETTLEMENT");
      expect(entries[0].direction).toBe("RECEIVABLE");
      expect(entries[0].amountDelta.equals(dec(-800))).toBe(true);
      const balance = await prisma.creditBalance.findFirstOrThrow({
        where: { counterpartyId: party.id },
      });
      expect(balance.balance.equals(dec(1200))).toBe(true);
    });

    it("rolls both legs back when the credit leg fails", async () => {
      const acc = await createAccount(account());
      const party = await makeParty();
      // No CreditBalance at all: settling 800 would drive the obligation
      // negative, which postCreditEntry refuses.
      await expect(
        postManualTransaction({
          kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
        }),
      ).rejects.toThrow(BankError);

      expect(await prisma.accountTransaction.count()).toBe(0);
      expect(await prisma.creditEntry.count()).toBe(0);
      const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
      expect(row.balance.equals(dec(0))).toBe(true);
    });

    it("rejects a settlement that exceeds the non-invoice remainder", async () => {
      const acc = await createAccount(account());
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id, currency: "LYD",
          direction: "RECEIVABLE", balance: dec(5000),
        },
      });
      await prisma.invoice.create({
        data: {
          ref: "SI0009", number: "INV-2026-0009", direction: "SALE", type: "INVOICE",
          status: "VALIDATED", customerId: party.id, currency: "LYD",
          total: dec(3000), paidAmount: dec(0),
        },
      });
      expect(
        (await getSettleableAmount({
          counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE",
        })).settleable.equals(dec(2000)),
      ).toBe(true);

      await expect(
        postManualTransaction({
          kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "2001",
        }),
      ).rejects.toThrow(BankError);

      // Exactly the remainder is allowed.
      await postManualTransaction({
        kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "2000",
      });
      expect(await prisma.accountTransaction.count({ where: { accountId: acc.id } })).toBe(1);
    });

    it("posts a payment against a PAYABLE", async () => {
      const acc = await createAccount(account({ openingBalance: "5000" }));
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id, currency: "LYD",
          direction: "PAYABLE", balance: dec(900),
        },
      });

      const txn = await postManualTransaction({
        kind: "PAY", accountId: acc.id, counterpartyId: party.id, amount: "400",
      });

      expect(txn.type).toBe("MANUAL_OUT");
      expect(txn.amountDelta.equals(dec(-400))).toBe(true);
      const entry = await prisma.creditEntry.findFirstOrThrow({ where: { cashTxnId: txn.id } });
      expect(entry.direction).toBe("PAYABLE");
      expect(entry.amountDelta.equals(dec(-400))).toBe(true);
    });

    it("posts an adjustment with its reason as the description", async () => {
      const acc = await createAccount(account({ openingBalance: "1000" }));

      const txn = await postManualTransaction({
        kind: "ADJUSTMENT", accountId: acc.id, sign: "out", amount: "20",
        reason: "جرد الصندوق ناقص ٢٠",
      });

      expect(txn.type).toBe("ADJUSTMENT");
      expect(txn.sourceType).toBe("MANUAL");
      expect(txn.description).toBe("جرد الصندوق ناقص ٢٠");
      expect(await prisma.creditEntry.count()).toBe(0);
    });

    it("enforces banking:manual-entry and banking:adjust independently", async () => {
      const acc = await createAccount(account({ openingBalance: "1000" }));

      await asUser(["banking:read", "banking:manual-entry"]);
      await expect(
        postManualTransaction({
          kind: "ADJUSTMENT", accountId: acc.id, sign: "in", amount: "5", reason: "x",
        }),
      ).rejects.toThrow(ForbiddenError);

      await asUser(["banking:read", "banking:adjust"]);
      await expect(
        postManualTransaction({ kind: "OPENING", accountId: acc.id, sign: "in", amount: "5" }),
      ).rejects.toThrow(ForbiddenError);
    });
  });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm vitest run tests/banking/manual.test.ts -t "postManualTransaction"
```

Expected: FAIL — `postManualTransaction is not a function`.

- [ ] **Step 3: Write the implementation**

Append to `modules/banking/manual.ts` (and extend the imports at the top of the file):

```ts
import { getCurrentUser } from "@/lib/rbac/session";
import { BankError, postCreditEntry, postTransaction } from "./service";
import type { ManualTxnInput } from "./schema";
```

```ts
// --- §4.1 The four kinds ----------------------------------------------------

/** Parse the form's optional date; undefined means "now", which the ledger defaults to. */
function valueDateOf(date?: string): Date | undefined {
  if (!date) return undefined;
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/**
 * Write one manual ledger entry.
 *
 * Branches on the required `kind` discriminator, opens ONE transaction, and
 * delegates every write to the existing post-helpers. Nothing here computes a
 * balance; the two choke points still own that, along with the overdraft guard,
 * the voucher number and the frozen base value.
 */
export async function postManualTransaction(input: ManualTxnInput) {
  // Derived per kind, not once for the whole feature: an adjustment asserts a
  // number with no document behind it and is a strictly more dangerous act than
  // recording a receipt, so it is delegable separately (spec §4.6).
  await enforce(input.kind === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");
  const user = await getCurrentUser();
  const userId = user?.id ?? null;
  const valueDate = valueDateOf(input.date);
  const magnitude = new Prisma.Decimal(input.amount);

  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { id: true, currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    if (input.kind === "OPENING") {
      // "One per account" is enforced against the LEDGER, not the form. An
      // account created with a ZERO opening balance has no OPENING row —
      // createAccount skips the post — so it may still receive one here, which
      // is exactly the migrating client's case.
      //
      // Rows that are reversals, or that have been reversed, do not count: after
      // reversing a wrong opening balance an account holds two OPENING rows and
      // zero live ones, so a corrected one can be posted (spec §4.9.9).
      const live = await tx.accountTransaction.count({
        where: {
          accountId: account.id,
          type: "OPENING",
          reversalOfId: null,
          reversedBy: { is: null },
        },
      });
      if (live > 0) throw new BankError("OPENING_EXISTS");

      // A starting balance that lands in the middle of the ledger is not a
      // starting balance. Checked against the earliest row the account has.
      const earliest = await tx.accountTransaction.findFirst({
        where: { accountId: account.id },
        orderBy: { valueDate: "asc" },
        select: { valueDate: true },
      });
      const opensAt = valueDate ?? new Date();
      if (earliest && opensAt > earliest.valueDate) {
        throw new BankError("OPENING_TOO_LATE");
      }

      return postTransaction(tx, {
        accountId: account.id,
        type: "OPENING",
        amountDelta: input.sign === "out" ? magnitude.negated() : magnitude,
        sourceType: "MANUAL",
        valueDate,
        description: input.note ?? "Opening balance",
        userId,
        // A starting balance may state any position, including a negative one.
        allowNegative: true,
      });
    }

    if (input.kind === "ADJUSTMENT") {
      return postTransaction(tx, {
        accountId: account.id,
        type: "ADJUSTMENT",
        amountDelta: input.sign === "out" ? magnitude.negated() : magnitude,
        sourceType: "MANUAL",
        valueDate,
        // The reason IS the row's audit value, so it is the description rather
        // than a note tucked away beside it.
        description: input.reason,
        userId,
      });
    }

    // RECEIVE / PAY: cash leg AND credit leg, atomically. The two sides can
    // never be typed independently (spec D2).
    const direction = input.kind === "RECEIVE" ? "RECEIVABLE" : "PAYABLE";

    // The service enforces the §4.4 cap independently of the form: the form is a
    // courtesy, this is the rule.
    const { settleable } = await getSettleableAmount({
      counterpartyId: input.counterpartyId,
      // An obligation is per-currency, so a manual settlement can only touch
      // debt denominated in the paying account's own currency.
      currency: account.currency,
      direction,
    });
    if (magnitude.greaterThan(settleable)) throw new BankError("INVOICE_BACKED");

    const cashTxn = await postTransaction(tx, {
      accountId: account.id,
      type: input.kind === "RECEIVE" ? "MANUAL_IN" : "MANUAL_OUT",
      amountDelta: input.kind === "RECEIVE" ? magnitude : magnitude.negated(),
      counterpartyId: input.counterpartyId,
      sourceType: "MANUAL",
      valueDate,
      description: input.note ?? null,
      userId,
    });

    await postCreditEntry(tx, {
      counterpartyId: input.counterpartyId,
      currency: account.currency,
      direction,
      type: "SETTLEMENT",
      amountDelta: magnitude.negated(),
      // The pair needs no new correlation id: cashTxnId already links a credit
      // entry to the cash transaction that funded it.
      cashTxnId: cashTxn.id,
      sourceType: "MANUAL",
      valueDate,
      description: input.note ?? null,
      userId,
    });

    return cashTxn;
  });
}
```

- [ ] **Step 4: Run the tests**

```bash
pnpm vitest run tests/banking/manual.test.ts
```

Expected: PASS (all).

- [ ] **Step 5: Commit**

```bash
git add modules/banking/manual.ts tests/banking/manual.test.ts && git commit -m "feat(banking): post manual starting balances, receipts, payments and adjustments"
```

---

## Task 5: Third-party opening balances (§4.5)

**Files:**
- Modify: `modules/banking/manual.ts`
- Test: `tests/banking/manual.test.ts`

**Interfaces:**
- Consumes: `PartyOpeningInput` (Task 3), `postCreditEntry`.
- Produces: `postPartyOpeningBalance(input: PartyOpeningInput): Promise<CreditEntry>`

`statement.ts` already accumulates in `valueDate` order from a computed opening, so the row slots in with **no changes to the statement builder at all**. `resolveRefs` falls through to `null` for unknown source types, so an unlinked `OPENING` row degrades to a row without a link rather than breaking the statement.

- [ ] **Step 1: Write the failing test**

Append a new `describe` inside `describe("manual transactions", ...)` in `tests/banking/manual.test.ts`. Add the import:

```ts
import { postPartyOpeningBalance } from "@/modules/banking/manual";
import { getPartyStatement } from "@/modules/third-parties/statement";
```

```ts
  describe("party opening balance", () => {
    it("appears as the first statement line with the right running balance", async () => {
      const party = await makeParty("زبون");

      await postPartyOpeningBalance({
        counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE",
        amount: "3000", date: "2026-01-01",
      });
      // A later ordinary entry, so the running balance has something to run to.
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE",
          type: "ACCRUED", amountDelta: dec(500), valueDate: new Date("2026-02-01"),
        }),
      );

      const statement = await getPartyStatement({ partyId: party.id });
      const block = statement.blocks.find(
        (b) => b.currency === "LYD" && b.direction === "RECEIVABLE",
      )!;

      expect(block.lines[0].type).toBe("OPENING");
      expect(block.lines[0].href).toBeNull();
      expect(block.lines[0].balance.equals(dec(3000))).toBe(true);
      expect(block.lines[1].balance.equals(dec(3500))).toBe(true);
      expect(block.closing.equals(dec(3500))).toBe(true);
    });

    it("rejects a second opening for the same party, currency and direction", async () => {
      const party = await makeParty();
      const input = {
        counterpartyId: party.id, currency: "LYD" as const,
        direction: "RECEIVABLE" as const, amount: "100",
      };
      await postPartyOpeningBalance(input);
      await expect(postPartyOpeningBalance(input)).rejects.toThrow(BankError);

      // …but the same party's PAYABLE position is a different bucket.
      await postPartyOpeningBalance({ ...input, direction: "PAYABLE" });
      expect(await prisma.creditEntry.count({ where: { type: "OPENING" } })).toBe(2);
    });

    it("rejects an opening dated after an existing entry in that bucket", async () => {
      const party = await makeParty();
      await prisma.$transaction((tx) =>
        postCreditEntry(tx, {
          counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE",
          type: "ACCRUED", amountDelta: dec(100), valueDate: new Date("2026-01-05"),
        }),
      );
      await expect(
        postPartyOpeningBalance({
          counterpartyId: party.id, currency: "LYD", direction: "RECEIVABLE",
          amount: "50", date: "2026-03-01",
        }),
      ).rejects.toThrow(BankError);
    });

    it("requires banking:manual-entry", async () => {
      const party = await makeParty();
      await asUser(["banking:read"]);
      await expect(
        postPartyOpeningBalance({
          counterpartyId: party.id, currency: "LYD",
          direction: "RECEIVABLE", amount: "100",
        }),
      ).rejects.toThrow(ForbiddenError);
    });
  });
```

Add `postCreditEntry` to the `@/modules/banking/service` import at the top of the test file.

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm vitest run tests/banking/manual.test.ts -t "party opening balance"
```

Expected: FAIL — `postPartyOpeningBalance is not a function`.

- [ ] **Step 3: Write the implementation**

Append to `modules/banking/manual.ts`, and add `import type { ManualTxnInput, PartyOpeningInput } from "./schema";` (extend the existing type import):

```ts
// --- §4.5 Third-party opening balances --------------------------------------

/**
 * A party's starting position, as one OPENING CreditEntry.
 *
 * A stored column would have been the obvious move and is the wrong one: the
 * `opening` figure on a statement is already a computed sum of prior entries,
 * so a column would be a second source of truth for the same number. An entry
 * slots into the existing accumulation with no change to the statement builder
 * at all.
 *
 * No cash moves, which is why this has its own entry point on the third-party
 * page rather than living on a bank account screen.
 */
export async function postPartyOpeningBalance(input: PartyOpeningInput) {
  await enforce("banking:manual-entry");
  const user = await getCurrentUser();
  const valueDate = valueDateOf(input.date);

  return prisma.$transaction(async (tx) => {
    const party = await tx.thirdParty.findUnique({
      where: { id: input.counterpartyId },
      select: { id: true },
    });
    if (!party) throw new BankError("PARTY_NOT_FOUND");

    const scope = {
      counterpartyId: input.counterpartyId,
      currency: input.currency,
      direction: input.direction,
    };

    // One per (party, currency, direction) — a party can legitimately have both
    // a receivable and a payable opening position, and one in each currency they
    // trade in. Reversed rows and reversals don't count, same rule as §4.9.9.
    const live = await tx.creditEntry.count({
      where: { ...scope, type: "OPENING", reversalOfId: null, reversedBy: { is: null } },
    });
    if (live > 0) throw new BankError("OPENING_EXISTS");

    const earliest = await tx.creditEntry.findFirst({
      where: scope,
      orderBy: { valueDate: "asc" },
      select: { valueDate: true },
    });
    const opensAt = valueDate ?? new Date();
    if (earliest && opensAt > earliest.valueDate) {
      throw new BankError("OPENING_TOO_LATE");
    }

    return postCreditEntry(tx, {
      ...scope,
      type: "OPENING",
      // Positive: an opening position states a magnitude owed, and which way it
      // is owed is `direction`, not the sign.
      amountDelta: new Prisma.Decimal(input.amount),
      sourceType: "MANUAL",
      valueDate,
      description: input.note ?? "Opening balance",
      userId: user?.id ?? null,
    });
  });
}
```

- [ ] **Step 4: Run the tests**

```bash
pnpm vitest run tests/banking/manual.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/banking/manual.ts tests/banking/manual.test.ts && git commit -m "feat(banking): set a third party's opening balance as an OPENING credit entry"
```

---

## Task 6: Reversing a manual row (§4.9)

**Files:**
- Modify: `modules/banking/manual.ts`
- Test: `tests/banking/manual-reversal.test.ts` (new)

**Interfaces:**
- Consumes: everything from Tasks 2–5.
- Produces:
  - `reverseManualTransaction(txnId: string, input: ReversalInput): Promise<AccountTransaction>`
  - `reverseCreditEntry(entryId: string, input: ReversalInput): Promise<CreditEntry>`

**Guards (§4.9.4):**

| Guard | Error |
|---|---|
| `sourceType === "MANUAL"` | `NOT_MANUAL` |
| `reversedBy` is null | `ALREADY_REVERSED` |
| `reversalOfId` is null | `IS_REVERSAL` |
| Reason non-blank | `REQUIRED` (zod, at the action) |
| A `CreditEntry` with a `cashTxnId` may not be reversed directly | `REVERSE_VIA_CASH` |
| `valueDate >= original.valueDate` | `REVERSAL_BEFORE_ORIGINAL` |

**Overdraft (§4.9.5):** the reversal inherits the original's `allowNegative`, derived as `type === "OPENING"`. A receipt posted under the normal guard produces a reversal under the normal guard — so reversing a receipt whose cash has since been spent is correctly blocked. A starting balance was posted with `allowNegative: true`, so its reversal carries it too; otherwise a mistyped opening balance — the single most likely thing to need reversing — would be almost impossible to undo.

**Type (§4.9.7):** the reversing row keeps the original's `type`. This diverges from `reverseLoan`, which posts `ADJUSTMENT`, and the divergence is a correctness requirement: §4.7 excludes `ADJUSTMENT` from reporting, so a re-typed reversal would be filtered out while the original was still counted — the report would double-count the thing being undone.

**Permission (§4.9.8):** derived from the row being reversed, so reversal is never a way around the permission that created it.

- [ ] **Step 1: Write the failing tests**

Create `tests/banking/manual-reversal.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin, asUser } from "../helpers/auth";
import { dec } from "../helpers/fixtures";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { BankError, createAccount, getCashFlowThisMonth, postTransaction } from "@/modules/banking/service";
import {
  postManualTransaction,
  postPartyOpeningBalance,
  reverseCreditEntry,
  reverseManualTransaction,
} from "@/modules/banking/manual";

// ---------------------------------------------------------------------------
// Reversal (spec §4.9). Append-only means a mistyped amount is undone by a NEW
// row that offsets it — never by an edit and never by a delete. The original
// stays visible; the pointer lives on the reversal.
// ---------------------------------------------------------------------------

const account = (over: Partial<Parameters<typeof createAccount>[0]> = {}) => ({
  name: "حساب",
  type: "CASH" as const,
  currency: "LYD" as const,
  isDefault: false,
  ...over,
});

async function makeParty(name = "طرف") {
  const count = await prisma.thirdParty.count();
  return prisma.thirdParty.create({
    data: { code: `T${String(count + 1).padStart(4, "0")}`, name, isCustomer: true },
  });
}

async function partyWithReceivable(amount: string) {
  const party = await makeParty();
  await prisma.creditBalance.create({
    data: {
      counterpartyId: party.id, currency: "LYD",
      direction: "RECEIVABLE", balance: dec(amount),
    },
  });
  return party;
}

describe("manual reversal", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("undoes both legs of a receipt and repoints cashTxnId at the new cash row", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const original = await postManualTransaction({
      kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
    });

    const reversal = await reverseManualTransaction(original.id, { reason: "مبلغ خاطئ" });

    expect(reversal.reversalOfId).toBe(original.id);
    expect(reversal.type).toBe(original.type); // §4.9.7 — same type, so reports net
    expect(reversal.amountDelta.equals(dec(-800))).toBe(true);
    expect(reversal.sourceType).toBe("MANUAL");

    const entries = await prisma.creditEntry.findMany({ orderBy: { createdAt: "asc" } });
    expect(entries).toHaveLength(2);
    expect(entries[1].reversalOfId).toBe(entries[0].id);
    expect(entries[1].type).toBe(entries[0].type);
    expect(entries[1].amountDelta.equals(dec(800))).toBe(true);
    expect(entries[1].cashTxnId).toBe(reversal.id);

    // Both ledgers are back where they started, with four rows to show for it.
    const acct = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(acct.balance.equals(dec(0))).toBe(true);
    const balance = await prisma.creditBalance.findFirstOrThrow({
      where: { counterpartyId: party.id },
    });
    expect(balance.balance.equals(dec(2000))).toBe(true);
  });

  it("rejects reversing the same row twice, and reversing a reversal", async () => {
    const acc = await createAccount(account());
    const original = await postManualTransaction({
      kind: "OPENING", accountId: acc.id, sign: "in", amount: "500",
    });
    const reversal = await reverseManualTransaction(original.id, { reason: "خطأ" });

    await expect(
      reverseManualTransaction(original.id, { reason: "مرة أخرى" }),
    ).rejects.toThrow(BankError);
    await expect(
      reverseManualTransaction(reversal.id, { reason: "لا" }),
    ).rejects.toThrow(BankError);
  });

  it("rejects reversing a non-manual row", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const documentBacked = await prisma.$transaction((tx) =>
      postTransaction(tx, {
        accountId: acc.id, type: "INVOICE_PAYMENT_IN",
        amountDelta: dec(100), sourceType: "INVOICE", sourceId: "whatever",
      }),
    );
    await expect(
      reverseManualTransaction(documentBacked.id, { reason: "x" }),
    ).rejects.toThrow(BankError);
  });

  it("refuses to reverse a credit entry that carries a cashTxnId", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    await postManualTransaction({
      kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
    });
    const entry = await prisma.creditEntry.findFirstOrThrow();

    await expect(reverseCreditEntry(entry.id, { reason: "x" })).rejects.toThrow(BankError);
  });

  it("reverses a standalone party OPENING entry directly", async () => {
    const party = await makeParty();
    const opening = await postPartyOpeningBalance({
      counterpartyId: party.id, currency: "LYD",
      direction: "RECEIVABLE", amount: "3000",
    });

    const reversal = await reverseCreditEntry(opening.id, { reason: "رقم خاطئ" });

    expect(reversal.reversalOfId).toBe(opening.id);
    expect(reversal.type).toBe("OPENING");
    expect(reversal.amountDelta.equals(dec(-3000))).toBe(true);
    const balance = await prisma.creditBalance.findFirstOrThrow({
      where: { counterpartyId: party.id },
    });
    expect(balance.balance.equals(dec(0))).toBe(true);
  });

  it("blocks reversing a receipt whose cash is gone, but not a starting balance", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const receipt = await postManualTransaction({
      kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
    });
    // Spend it.
    await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId: acc.id, type: "EXPENSE", amountDelta: dec(-800) }),
    );
    await expect(
      reverseManualTransaction(receipt.id, { reason: "خطأ" }),
    ).rejects.toThrow(BankError);

    // A starting balance was posted with allowNegative, and so is its reversal —
    // otherwise the most likely thing to need undoing would be un-undoable.
    const other = await createAccount(account());
    const opening = await postManualTransaction({
      kind: "OPENING", accountId: other.id, sign: "in", amount: "100",
    });
    await prisma.$transaction((tx) =>
      postTransaction(tx, { accountId: other.id, type: "EXPENSE", amountDelta: dec(-100) }),
    );
    await reverseManualTransaction(opening.id, { reason: "رقم خاطئ" });
    const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: other.id } });
    expect(row.balance.equals(dec(-100))).toBe(true);
  });

  it("rejects a reversal dated before the original", async () => {
    const acc = await createAccount(account());
    const original = await postManualTransaction({
      kind: "OPENING", accountId: acc.id, sign: "in", amount: "500",
      date: "2026-03-01",
    });
    await expect(
      reverseManualTransaction(original.id, { reason: "خطأ", date: "2026-02-01" }),
    ).rejects.toThrow(BankError);

    // The original's OWN date is allowed: a typo noticed minutes later nets to
    // zero on every statement while leaving both rows visible.
    await reverseManualTransaction(original.id, { reason: "خطأ", date: "2026-03-01" });
  });

  it("lets a corrected starting balance be posted after reversing a wrong one", async () => {
    const acc = await createAccount(account());
    const wrong = await postManualTransaction({
      kind: "OPENING", accountId: acc.id, sign: "in", amount: "5000",
    });
    await reverseManualTransaction(wrong.id, { reason: "صفر زائد" });

    await postManualTransaction({
      kind: "OPENING", accountId: acc.id, sign: "in", amount: "500",
    });

    const row = await prisma.bankAccount.findUniqueOrThrow({ where: { id: acc.id } });
    expect(row.balance.equals(dec(500))).toBe(true);
    expect(await prisma.accountTransaction.count({ where: { type: "OPENING" } })).toBe(3);
  });

  it("nets an original and its reversal to zero in cash-flow reporting", async () => {
    const acc = await createAccount(account());
    const party = await partyWithReceivable("2000");
    const receipt = await postManualTransaction({
      kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "800",
    });
    const before = await getCashFlowThisMonth();
    expect(before.inflow).toBe("800.00");

    await reverseManualTransaction(receipt.id, { reason: "خطأ" });

    const after = await getCashFlowThisMonth();
    expect(after.net).toBe("0.00");
    expect(after.inflow).toBe("800.00");
    expect(after.outflow).toBe("800.00");
  });

  it("derives the permission from the row being reversed", async () => {
    const acc = await createAccount(account({ openingBalance: "1000" }));
    const adjustment = await postManualTransaction({
      kind: "ADJUSTMENT", accountId: acc.id, sign: "out", amount: "20", reason: "جرد",
    });

    await asUser(["banking:read", "banking:manual-entry"]);
    await expect(
      reverseManualTransaction(adjustment.id, { reason: "خطأ" }),
    ).rejects.toThrow(ForbiddenError);

    await asUser(["banking:read", "banking:adjust"]);
    await reverseManualTransaction(adjustment.id, { reason: "خطأ" });
    expect(await prisma.accountTransaction.count({ where: { type: "ADJUSTMENT" } })).toBe(2);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm vitest run tests/banking/manual-reversal.test.ts
```

Expected: FAIL — `reverseManualTransaction is not a function`. (The cash-flow test will additionally fail until Task 7; that is expected and is called out there.)

- [ ] **Step 3: Write the implementation**

Append to `modules/banking/manual.ts`, extending the type import to `import type { ManualTxnInput, PartyOpeningInput, ReversalInput } from "./schema";`:

```ts
// --- §4.9 Reversal ----------------------------------------------------------
//
// The client will mistype an amount on day one. Append-only means the fix is a
// new row that undoes the old one, never an edit and never a delete.
//
// Both existing reversals in this codebase hang off a HEADER document —
// reverseTransfer reverses an AccountTransfer, reverseLoan reverses a Loan. A
// manual entry has no header, so the link lives on the ledger rows themselves.
// The cash/credit pairing needs no new correlation id: CreditEntry.cashTxnId
// already links a credit entry to the cash transaction that funded it.

/**
 * `allowNegative` as the ORIGINAL was posted with it (spec §4.9.5).
 *
 * Only OPENING rows are written with the guard bypassed, so the flag is
 * recoverable from the type rather than needing a column. The consequence is
 * deliberate on both sides: reversing a receipt whose cash has since been spent
 * is blocked, exactly as `reverseLoan` can be blocked on a borrowed reversal,
 * while a mistyped starting balance stays undoable.
 */
const inheritsAllowNegative = (type: string) => type === "OPENING";

/** Today by default; never before the original (spec §4.9.6). */
function reversalDate(input: ReversalInput, originalValueDate: Date): Date {
  const chosen = valueDateOf(input.date) ?? new Date();
  if (chosen < originalValueDate) throw new BankError("REVERSAL_BEFORE_ORIGINAL");
  return chosen;
}

/**
 * Undo one manual cash row, taking its credit leg with it.
 *
 * The reversing row keeps the original's `type`. This diverges from reverseLoan,
 * which posts ADJUSTMENT, and the divergence is a correctness requirement rather
 * than a preference: §4.7 excludes ADJUSTMENT from reporting, so re-typing a
 * reversed SETTLEMENT would leave the original counted and its reversal filtered
 * out — the report would DOUBLE-COUNT the thing being undone. Keeping the type
 * means every reporting filter nets the pair without knowing reversals exist.
 * reverseLoan had no reversalOfId to lean on; these rows have the link.
 */
export async function reverseManualTransaction(txnId: string, input: ReversalInput) {
  const original = await prisma.accountTransaction.findUnique({
    where: { id: txnId },
    select: {
      id: true,
      accountId: true,
      type: true,
      amountDelta: true,
      counterpartyId: true,
      sourceType: true,
      valueDate: true,
      reversalOfId: true,
      reversedBy: { select: { id: true } },
      creditSettlements: {
        select: {
          id: true,
          counterpartyId: true,
          currency: true,
          direction: true,
          type: true,
          amountDelta: true,
          reversalOfId: true,
          reversedBy: { select: { id: true } },
        },
      },
    },
  });
  if (!original) throw new BankError("TXN_NOT_FOUND");

  // Derived from the row being reversed, so reversal is never a way around the
  // permission that created it (spec §4.9.8).
  await enforce(original.type === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");

  // Not a general undo button for the ledger: invoice payments, transfers and
  // salaries have their own reversal paths, with their own document bookkeeping.
  if (original.sourceType !== "MANUAL") throw new BankError("NOT_MANUAL");
  if (original.reversedBy) throw new BankError("ALREADY_REVERSED");
  if (original.reversalOfId) throw new BankError("IS_REVERSAL");

  const valueDate = reversalDate(input, original.valueDate);
  const user = await getCurrentUser();
  const userId = user?.id ?? null;

  return prisma.$transaction(async (tx) => {
    const reversal = await postTransaction(tx, {
      accountId: original.accountId,
      type: original.type,
      amountDelta: original.amountDelta.negated(),
      counterpartyId: original.counterpartyId,
      sourceType: "MANUAL",
      valueDate,
      description: input.reason,
      userId,
      allowNegative: inheritsAllowNegative(original.type),
    });
    await tx.accountTransaction.update({
      where: { id: reversal.id },
      data: { reversalOfId: original.id },
    });

    for (const entry of original.creditSettlements) {
      if (entry.reversedBy || entry.reversalOfId) continue;
      const posted = await postCreditEntry(tx, {
        counterpartyId: entry.counterpartyId,
        currency: entry.currency,
        direction: entry.direction,
        type: entry.type,
        amountDelta: entry.amountDelta.negated(),
        // Pointing at the NEW cash row, so the reversed pair is as discoverable
        // as the original pair was.
        cashTxnId: reversal.id,
        sourceType: "MANUAL",
        valueDate,
        description: input.reason,
        userId,
        allowNegative: inheritsAllowNegative(entry.type),
      });
      await tx.creditEntry.update({
        where: { id: posted.id },
        data: { reversalOfId: entry.id },
      });
    }

    return tx.accountTransaction.findUniqueOrThrow({ where: { id: reversal.id } });
  });
}

/**
 * Undo a STANDALONE manual credit entry — in practice, a party opening balance.
 *
 * An entry carrying a `cashTxnId` is refused: reversing one leg alone would
 * desync the two ledgers. Reverse the cash row instead; it takes the credit leg
 * with it.
 */
export async function reverseCreditEntry(entryId: string, input: ReversalInput) {
  const original = await prisma.creditEntry.findUnique({
    where: { id: entryId },
    select: {
      id: true,
      counterpartyId: true,
      currency: true,
      direction: true,
      type: true,
      amountDelta: true,
      cashTxnId: true,
      sourceType: true,
      valueDate: true,
      reversalOfId: true,
      reversedBy: { select: { id: true } },
    },
  });
  if (!original) throw new BankError("ENTRY_NOT_FOUND");

  await enforce(original.type === "ADJUSTMENT" ? "banking:adjust" : "banking:manual-entry");

  if (original.sourceType !== "MANUAL") throw new BankError("NOT_MANUAL");
  if (original.cashTxnId) throw new BankError("REVERSE_VIA_CASH");
  if (original.reversedBy) throw new BankError("ALREADY_REVERSED");
  if (original.reversalOfId) throw new BankError("IS_REVERSAL");

  const valueDate = reversalDate(input, original.valueDate);
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    const posted = await postCreditEntry(tx, {
      counterpartyId: original.counterpartyId,
      currency: original.currency,
      direction: original.direction,
      type: original.type,
      amountDelta: original.amountDelta.negated(),
      sourceType: "MANUAL",
      valueDate,
      description: input.reason,
      userId: user?.id ?? null,
      allowNegative: inheritsAllowNegative(original.type),
    });
    return tx.creditEntry.update({
      where: { id: posted.id },
      data: { reversalOfId: original.id },
    });
  });
}
```

- [ ] **Step 4: Run the tests (one is expected to still fail)**

```bash
pnpm vitest run tests/banking/manual-reversal.test.ts
```

Expected: all PASS **except** `"nets an original and its reversal to zero in cash-flow reporting"`, which Task 7 fixes. Do not chase it here.

- [ ] **Step 5: Commit**

```bash
git add modules/banking/manual.ts tests/banking/manual-reversal.test.ts && git commit -m "feat(banking): reverse a manual ledger row with a linked offsetting row"
```

---

## Task 7: Reporting exclusions (§4.7)

**Files:**
- Modify: `modules/banking/service.ts` (`getCashFlowThisMonth`, ~line 1818-1856)
- Test: `tests/banking/manual-reversal.test.ts` (the failing test from Task 6), plus a new case in `tests/banking/manual.test.ts`

**The enumeration §4.7 asks for.** Run the search yourself rather than trusting this list, but the result is smaller than the spec feared:

```bash
grep -rn "amountDeltaBase" modules lib app --include=*.ts --include=*.tsx | grep -v generated
```

- `modules/banking/service.ts` — `postTransaction` / `postCreditEntry` **write** it. Not a report.
- `modules/banking/service.ts:1831` — **`getCashFlowThisMonth` is the only aggregate that sums it.** It already excludes `TRANSFER_IN`, `TRANSFER_OUT`, `OPENING`. `ADJUSTMENT` must join them.
- `modules/banking/service.ts:1992` — `getVoucherForPrint`, a single row's own printed value. Not a rollup.
- `modules/third-parties/statement.ts:395` — one statement line's own base value. Not a rollup.

Two further checks the spec asks for by name:
- **Expense reporting / `ExpenseCategory` rollup:** reads the `Expense` **document** model (`listExpenses`, `categoryId`), never `AccountTransaction`. A manual row cannot enter it, because a manual row creates no `Expense`. **No change needed** — verified, not assumed.
- **`sumCashByCurrency`:** groups `BankAccount.balance`, a *position*. Opening balances and adjustments legitimately belong in a position — that is the whole point of being able to state one. **No change needed** — verified, not assumed.
- `MANUAL_IN` / `MANUAL_OUT` are deliberately **not** excluded: they are real cash that really moved, and hiding them from cash flow would be the bug.

- [ ] **Step 1: Write the failing test**

Append to the `describe("postManualTransaction", ...)` block in `tests/banking/manual.test.ts`, adding `getCashFlowThisMonth` to the `@/modules/banking/service` import:

```ts
    it("keeps adjustments and opening balances out of cash-flow reporting", async () => {
      const acc = await createAccount(account());
      const party = await makeParty();
      await prisma.creditBalance.create({
        data: {
          counterpartyId: party.id, currency: "LYD",
          direction: "RECEIVABLE", balance: dec(5000),
        },
      });

      await postManualTransaction({
        kind: "OPENING", accountId: acc.id, sign: "in", amount: "1000",
      });
      await postManualTransaction({
        kind: "ADJUSTMENT", accountId: acc.id, sign: "out", amount: "20", reason: "جرد",
      });
      // A real receipt, which MUST still be counted.
      await postManualTransaction({
        kind: "RECEIVE", accountId: acc.id, counterpartyId: party.id, amount: "300",
      });

      const flow = await getCashFlowThisMonth();
      expect(flow.inflow).toBe("300.00");
      expect(flow.outflow).toBe("0.00");
    });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm vitest run tests/banking/manual.test.ts -t "cash-flow" tests/banking/manual-reversal.test.ts -t "nets an original"
```

Expected: FAIL — outflow reads `20.00`, and the reversal test's net is non-zero.

- [ ] **Step 3: Exclude `ADJUSTMENT` from the cash-flow rollup**

In `modules/banking/service.ts`, in `getCashFlowThisMonth`, change the `where` clause:

```ts
    where: {
      valueDate: { gte: from },
      // Transfers between our own accounts are not income or expenditure.
      // OPENING and ADJUSTMENT move a balance but are ASSERTIONS rather than
      // events — a starting position carried in from before go-live, and a
      // correction with no document behind it. Counting either as a flow would
      // report a number nobody earned or spent (spec §4.7).
      //
      // MANUAL_IN / MANUAL_OUT are deliberately NOT excluded: that is real cash
      // that really moved, just recorded by hand.
      type: { notIn: ["TRANSFER_IN", "TRANSFER_OUT", "OPENING", "ADJUSTMENT"] },
      account: { status: "ACTIVE" },
    },
```

Also extend the function's doc comment, after the transfers paragraph:

```ts
 * Opening balances and adjustments are excluded for a different reason: they are
 * assertions, not events. See spec §4.7 — and note that a reversal keeps its
 * original's type precisely so that a reversed row and its reversal net here
 * without this function knowing reversals exist.
```

- [ ] **Step 4: Run both suites**

```bash
pnpm vitest run tests/banking
```

Expected: PASS, including `"nets an original and its reversal to zero in cash-flow reporting"`.

- [ ] **Step 5: Commit**

```bash
git add modules/banking/service.ts tests/banking && git commit -m "fix(banking): exclude adjustments from cash-flow reporting"
```

---

## Task 8: Server actions and read wrappers

**Files:**
- Modify: `modules/banking/actions.ts`

**Interfaces:**
- Produces:
  - `postManualTransactionAction(_prev: DialogFormState, formData: FormData): Promise<DialogFormState>`
  - `postPartyOpeningAction(_prev: DialogFormState, formData: FormData): Promise<DialogFormState>`
  - `reverseTransactionAction(txnId: string, _prev: DialogFormState, formData: FormData): Promise<DialogFormState>`
  - `reverseCreditEntryAction(entryId: string, _prev: DialogFormState, formData: FormData): Promise<DialogFormState>`
  - `ManualFormState = DialogFormState & { blockedBy?: { id: string; label: string }[] }`

- [ ] **Step 1: Add the actions**

Append to `modules/banking/actions.ts`. Extend the existing `./schema` import with `manualTxnInputSchema, manualTxnFormToRaw, partyOpeningInputSchema, partyOpeningFormToRaw, reversalInputSchema, reversalFormToRaw`, and add:

```ts
import {
  postManualTransaction,
  postPartyOpeningBalance,
  reverseCreditEntry,
  reverseManualTransaction,
} from "./manual";
```

```ts
// --- Manual ledger entries (spec §4) ----------------------------------------
//
// All four return DialogFormState: every one of these is typed in a dialog that
// closes on success, and a BankError code is surfaced as a form-level message
// the dialog localizes through dict.banking.errors.

export async function postManualTransactionAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = manualTxnInputSchema.safeParse(manualTxnFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let accountId: string;
  try {
    const txn = await postManualTransaction(parsed.data);
    accountId = txn.accountId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/banking/${accountId}`);
  revalidatePath("/banking");
  return { ok: true };
}

export async function postPartyOpeningAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = partyOpeningInputSchema.safeParse(partyOpeningFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await postPartyOpeningBalance(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/third-parties/${parsed.data.counterpartyId}`);
  return { ok: true };
}

export async function reverseTransactionAction(
  txnId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = reversalInputSchema.safeParse(reversalFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let accountId: string;
  try {
    const reversal = await reverseManualTransaction(txnId, parsed.data);
    accountId = reversal.accountId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/banking/${accountId}`);
  revalidatePath("/banking");
  return { ok: true };
}

export async function reverseCreditEntryAction(
  entryId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = reversalInputSchema.safeParse(reversalFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let counterpartyId: string;
  try {
    const reversal = await reverseCreditEntry(entryId, parsed.data);
    counterpartyId = reversal.counterpartyId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/third-parties/${counterpartyId}`);
  return { ok: true };
}
```

- [ ] **Step 2: Name the blocking invoices when the §4.4 cap rejects**

§4.4 requires the form to *name the invoices, with links, saying to record those as invoice payments so the invoices close too.* The cheapest honest way to deliver that is on the rejection itself: the action already knows the party and the account, so on catching `INVOICE_BACKED` it re-reads the breakdown and hands the labels back for the dialog to render.

This is deliberately a post-submit message rather than a live cap that greys the field out as you type. §4.4 is explicit that *the form is a courtesy, the service is the rule* — a live cap would need a fetch on every counterparty change and would still not be the authority. If the client later asks for the live version, `getSettleableAmount` is already the query to wire it to.

In `modules/banking/actions.ts`, add the state type above the actions:

```ts
/** DialogFormState plus the open invoices that blocked a manual settlement. */
export type ManualFormState = DialogFormState & {
  blockedBy?: { id: string; label: string }[];
};
```

and change `postManualTransactionAction`'s signature to `(_prev: ManualFormState, formData: FormData): Promise<ManualFormState>`, replacing its `catch` block with:

```ts
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) {
      // Name what is holding the debt, so the message is actionable rather than
      // merely correct. Best-effort: a failure to enumerate must not replace the
      // real error with a different one.
      if (error.code === "INVOICE_BACKED" && parsed.data.kind !== "OPENING" &&
          parsed.data.kind !== "ADJUSTMENT") {
        try {
          const account = await getAccountById(parsed.data.accountId);
          if (account) {
            const { invoices } = await getSettleableAmount({
              counterpartyId: parsed.data.counterpartyId,
              currency: account.currency,
              direction: parsed.data.kind === "RECEIVE" ? "RECEIVABLE" : "PAYABLE",
            });
            return {
              errors: { _form: [error.code] },
              blockedBy: invoices.map((i) => ({ id: i.id, label: i.label })),
            };
          }
        } catch {
          // fall through to the plain code
        }
      }
      return { errors: { _form: [error.code] } };
    }
    throw error;
  }
```

Add to the imports: `getSettleableAmount` from `./manual` (extend the existing import) and `import { getAccountById } from "./queries";`.

- [ ] **Step 3: Verify**

```bash
pnpm exec tsc --noEmit && pnpm lint
```

Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add modules/banking/actions.ts && git commit -m "feat(banking): server actions for manual entries, party openings and reversals"
```

---

## Task 9: Dictionary strings

**Files:**
- Modify: `lib/i18n/dictionaries/en.ts` (the `banking` object)
- Modify: `lib/i18n/dictionaries/ar.ts` (the same key paths)

Arabic is primary; English is the secondary translation. `ar.ts` is typed against `en.ts`, so a missing key is a compile error — add both in the same commit.

- [ ] **Step 1: Add the `manual` block to `en.ts`**

Inside `banking:` in `lib/i18n/dictionaries/en.ts`, after the `txnType` object, add:

```ts
    manual: {
      trigger: "Add transaction",
      title: "Add a transaction by hand",
      // The discriminator. It leads the form because everything else follows
      // from it, and because a manual row must say what kind of thing it is.
      kind: "What is this?",
      kinds: {
        OPENING: "Starting balance",
        RECEIVE: "Received from someone",
        PAY: "Paid to someone",
        ADJUSTMENT: "Adjustment",
      },
      sign: "Direction",
      signIn: "Money in",
      signOut: "Money out",
      amount: "Amount",
      counterparty: "Counterparty",
      reason: "Reason",
      reasonHint: "Says why this number was asserted. It is the row's whole audit value.",
      date: "Date",
      note: "Note",
      submit: "Post",
      success: "Transaction added.",
      settleableHint: "Settleable by hand: {amount}",
      badge: "Manual",
      // Third-party opening balance.
      partyTrigger: "Set opening balance",
      partyTitle: "Opening balance",
      partySuccess: "Opening balance recorded.",
      currency: "Currency",
      direction: "Direction",
      directions: { RECEIVABLE: "They owe us", PAYABLE: "We owe them" },
      // Reversal.
      reverse: "Reverse",
      reverseTitle: "Reverse this entry",
      reverseBody:
        "This posts a new row that undoes this one. Nothing is edited or deleted — both rows stay on the ledger.",
      reverseSuccess: "Entry reversed.",
      reversed: "Reversed",
      reversalOf: "Reverses {ref}",
    },
```

- [ ] **Step 2: Add the error strings to `en.ts`**

In the same `banking.errors` object, after `TRANSFER_IS_REVERSAL`, add:

```ts
      TXN_NOT_FOUND: "Transaction not found.",
      ENTRY_NOT_FOUND: "Entry not found.",
      OPENING_EXISTS: "A starting balance has already been set. Reverse it first if it was wrong.",
      OPENING_TOO_LATE: "A starting balance must be dated on or before the earliest existing entry.",
      INVOICE_BACKED:
        "This debt is backed by open invoices. Record the payment against the invoices so they close too.",
      NOT_MANUAL: "Only manually entered rows can be reversed here.",
      IS_REVERSAL: "A reversal can't itself be reversed.",
      REVERSE_VIA_CASH: "Reverse the cash transaction instead — it undoes this entry with it.",
      REVERSAL_BEFORE_ORIGINAL: "A reversal can't be dated before the entry it undoes.",
```

- [ ] **Step 3: Mirror both blocks in `ar.ts`**

At the identical key paths in `lib/i18n/dictionaries/ar.ts`:

```ts
    manual: {
      trigger: "إضافة حركة",
      title: "إضافة حركة يدوية",
      kind: "نوع الحركة",
      kinds: {
        OPENING: "رصيد أول المدة",
        RECEIVE: "قبض من جهة",
        PAY: "صرف لجهة",
        ADJUSTMENT: "تسوية",
      },
      sign: "الاتجاه",
      signIn: "وارد",
      signOut: "صادر",
      amount: "المبلغ",
      counterparty: "الجهة",
      reason: "السبب",
      reasonHint: "يوضح سبب إثبات هذا الرقم، وهو كامل قيمة السطر في التدقيق.",
      date: "التاريخ",
      note: "ملاحظة",
      submit: "إثبات",
      success: "تمت إضافة الحركة.",
      settleableHint: "القابل للتسوية يدويًا: {amount}",
      badge: "يدوي",
      partyTrigger: "تحديد رصيد أول المدة",
      partyTitle: "رصيد أول المدة",
      partySuccess: "تم تسجيل رصيد أول المدة.",
      currency: "العملة",
      direction: "الاتجاه",
      directions: { RECEIVABLE: "له علينا", PAYABLE: "علينا له" },
      reverse: "عكس",
      reverseTitle: "عكس هذه الحركة",
      reverseBody:
        "سيتم إثبات سطر جديد يلغي هذا السطر. لا يتم تعديل أو حذف أي شيء — يبقى السطران في السجل.",
      reverseSuccess: "تم عكس الحركة.",
      reversed: "معكوس",
      reversalOf: "يعكس {ref}",
    },
```

```ts
      TXN_NOT_FOUND: "الحركة غير موجودة.",
      ENTRY_NOT_FOUND: "القيد غير موجود.",
      OPENING_EXISTS: "تم تحديد رصيد أول المدة مسبقًا. اعكسه أولًا إن كان خاطئًا.",
      OPENING_TOO_LATE: "يجب أن يكون تاريخ رصيد أول المدة في أو قبل أقدم حركة مسجلة.",
      INVOICE_BACKED:
        "هذا الدين مرتبط بفواتير مفتوحة. سجّل الدفعة على الفواتير حتى تُقفل هي الأخرى.",
      NOT_MANUAL: "لا يمكن عكس إلا الحركات المُدخلة يدويًا.",
      IS_REVERSAL: "لا يمكن عكس حركة عاكسة.",
      REVERSE_VIA_CASH: "اعكس الحركة النقدية بدلًا من ذلك — فهي تلغي هذا القيد معها.",
      REVERSAL_BEFORE_ORIGINAL: "لا يمكن تأريخ العكس قبل الحركة التي يلغيها.",
```

- [ ] **Step 4: Verify the dictionaries stay in lockstep**

```bash
pnpm exec tsc --noEmit
```

Expected: clean. A missing or misspelled `ar.ts` key fails here.

- [ ] **Step 5: Commit**

```bash
git add lib/i18n/dictionaries && git commit -m "i18n(banking): strings for manual entries, party openings and reversals"
```

---

## Task 10: The account-page dialog and the ledger markers

**Files:**
- Create: `modules/banking/components/manual-txn-dialog.tsx`
- Create: `modules/banking/components/txn-reverse-button.tsx`
- Modify: `modules/banking/service.ts` (`txnInclude`)
- Modify: `modules/banking/transaction-columns.tsx`
- Modify: `app/(app)/banking/[id]/page.tsx`

**Interfaces:**
- Consumes: `postManualTransactionAction`, `reverseTransactionAction` (Task 8); `getCounterpartyOptions` (already in `queries.ts`); `dict.banking.manual` (Task 9).
- Produces:
  - `<ManualTxnDialog accountId currency counterparties canManualEntry canAdjust />`
  - `<TxnReverseButton txnId />`
  - `transactionColumns({ showAccount?, canReverse? }): Column<LedgerRow>[]`

**§4.8 requirement:** a visible marker distinguishing manual rows from document-backed ones — *a user must be able to see at a glance how much of a balance was asserted rather than earned.* **§4.9.10:** both rows of a reversed pair must be marked, or the ledger reads as duplicate entries.

- [ ] **Step 1: Include the reversal relations on ledger rows**

In `modules/banking/service.ts`, replace `txnInclude` (line ~432):

```ts
const txnInclude = {
  account: { select: { id: true, ref: true, name: true, currency: true } },
  counterparty: { select: { id: true, code: true, name: true } },
  // Both sides of a reversed pair have to be visibly marked or the ledger reads
  // as duplicate entries (spec §4.9.10). Same include pattern as getTransfer.
  reversalOf: { select: { id: true, ref: true } },
  reversedBy: { select: { id: true, ref: true } },
} satisfies Prisma.AccountTransactionInclude;
```

- [ ] **Step 2: Create the reverse button**

Create `modules/banking/components/txn-reverse-button.tsx`:

```tsx
"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reverseTransactionAction, type DialogFormState } from "../actions";

// Transactions have no detail page — the voucher link is the only handle anyone
// has on one — so the reversal action lives in the ledger row beside it. Only
// rendered for rows that pass the §4.9.4 guards; the server checks them again.
//
// A dialog rather than a plain confirm, because the reason is required and is
// the reversal's entire audit value.
export function TxnReverseButton({ txnId }: { txnId: string }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    reverseTransactionAction.bind(null, txnId),
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.reverseSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.reverseSuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button type="button" variant="ghost" size="sm" />}
      >
        <Undo2 className="rtl:-scale-x-100" />
        {t.reverse}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.reverseTitle}</DialogTitle>
        </DialogHeader>
        <form action={formAction} className="space-y-4">
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}
          <p className="text-sm text-muted-foreground">{t.reverseBody}</p>

          <div className="space-y-2">
            <Label htmlFor="rev-reason">{t.reason}</Label>
            <Textarea id="rev-reason" name="reason" rows={2} />
            {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="rev-date">{t.date}</Label>
            {/* Defaults to today on the server: that is when the correction
                actually happened, and a reversal silently backdated into a
                closed month would change a statement someone already printed. */}
            <Input id="rev-date" name="date" type="date" />
            {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={pending}>
              {t.reverse}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 3: Mark manual and reversed rows in the ledger columns**

In `modules/banking/transaction-columns.tsx`, add the imports:

```tsx
import { Badge } from "@/components/ui/badge";
import { TxnReverseButton } from "./components/txn-reverse-button";
```

Change the signature:

```tsx
export function transactionColumns({
  showAccount = true,
  canReverse = false,
}: { showAccount?: boolean; canReverse?: boolean } = {}): Column<LedgerRow>[] {
```

Replace the `type` column with one that carries the markers:

```tsx
    {
      id: "type",
      header: header("type"),
      cell: (row, { locale }) => {
        const t = (locale === "ar" ? ar : en).banking.manual;
        return (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className={cn(row.reversedBy && "text-muted-foreground line-through")}>
              {typeLabel(row.type, locale)}
            </span>
            {/* How much of this balance was asserted rather than earned has to
                be visible at a glance (spec §4.8). */}
            {row.sourceType === "MANUAL" && (
              <Badge variant="secondary">{t.badge}</Badge>
            )}
            {row.reversedBy && <Badge variant="outline">{t.reversed}</Badge>}
            {row.reversalOf && (
              <Badge variant="outline">
                {t.reversalOf.replace("{ref}", row.reversalOf.ref ?? "—")}
              </Badge>
            )}
          </span>
        );
      },
      exportValue: (row, { locale }) => typeLabel(row.type, locale),
    },
```

Then extend the trailing `voucher` column's cell so the reverse control sits beside the voucher link:

```tsx
      cell: (row, { locale }) => {
        // §4.9.4, mirrored client-side: only a manual row that is neither a
        // reversal nor already reversed offers the action. The server enforces
        // the same, so this is presentation, not the check.
        const reversible =
          canReverse &&
          row.sourceType === "MANUAL" &&
          !row.reversalOfId &&
          !row.reversedBy;
        return (
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <Link
              href={`/banking/transactions/${row.id}/voucher?from=${row.account.id}`}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              {(locale === "ar" ? ar : en).banking.voucher.action}
            </Link>
            {reversible && <TxnReverseButton txnId={row.id} />}
          </span>
        );
      },
```

- [ ] **Step 4: Create the manual-entry dialog**

Create `modules/banking/components/manual-txn-dialog.tsx`:

```tsx
"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { postManualTransactionAction, type ManualFormState } from "../actions";

type Kind = "OPENING" | "RECEIVE" | "PAY" | "ADJUSTMENT";
export type CounterpartyOption = { id: string; code: string; name: string };

/**
 * One "Add transaction" action on the account page.
 *
 * The first field is a REQUIRED discriminator and the rest of the form follows
 * from it — a manual row must declare what kind of thing it is rather than
 * arriving as a free-form amount. The kinds offered depend on the two
 * permissions, so an operator with banking:manual-entry alone never sees the
 * adjustment option.
 */
export function ManualTxnDialog({
  accountId,
  counterparties,
  canManualEntry,
  canAdjust,
}: {
  accountId: string;
  counterparties: CounterpartyOption[];
  canManualEntry: boolean;
  canAdjust: boolean;
}) {
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>(canManualEntry ? "OPENING" : "ADJUSTMENT");
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postManualTransactionAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  const kinds: Kind[] = [
    ...(canManualEntry ? (["OPENING", "RECEIVE", "PAY"] as Kind[]) : []),
    ...(canAdjust ? (["ADJUSTMENT"] as Kind[]) : []),
  ];
  const signed = kind === "OPENING" || kind === "ADJUSTMENT";
  const needsParty = kind === "RECEIVE" || kind === "PAY";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {t.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="accountId" value={accountId} />
          {err("_form") && (
            <ErrorBanner>
              {err("_form")}
              {/* §4.4: name what is holding the debt, with links, so the user
                  can go and record the payment where it will actually close an
                  invoice. */}
              {state.blockedBy && state.blockedBy.length > 0 && (
                <span className="mt-1 block">
                  {state.blockedBy.map((invoice, i) => (
                    <span key={invoice.id}>
                      {i > 0 && "، "}
                      <Link
                        href={`/invoices/${invoice.id}`}
                        className="font-mono underline"
                      >
                        {invoice.label}
                      </Link>
                    </span>
                  ))}
                </span>
              )}
            </ErrorBanner>
          )}

          <div className="space-y-2">
            <Label htmlFor="man-kind">{t.kind}</Label>
            <Select
              id="man-kind"
              name="kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as Kind)}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t.kinds[k]}
                </option>
              ))}
            </Select>
            {err("kind") && <p className="text-sm text-destructive">{err("kind")}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="man-amount">{t.amount}</Label>
              <Input
                id="man-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="man-date">{t.date}</Label>
              <Input id="man-date" name="date" type="date" />
              {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
            </div>
          </div>

          {/* A starting balance and an adjustment can go either way; a receipt
              and a payment already state their direction by being one. */}
          {signed && (
            <div className="space-y-2">
              <Label htmlFor="man-sign">{t.sign}</Label>
              <Select id="man-sign" name="sign" defaultValue="in">
                <option value="in">{t.signIn}</option>
                <option value="out">{t.signOut}</option>
              </Select>
              {err("sign") && <p className="text-sm text-destructive">{err("sign")}</p>}
            </div>
          )}

          {needsParty && (
            <div className="space-y-2">
              <Label htmlFor="man-party">{t.counterparty}</Label>
              <Select id="man-party" name="counterpartyId" defaultValue="">
                <option value="" disabled>
                  —
                </option>
                {counterparties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </Select>
              {err("counterpartyId") && (
                <p className="text-sm text-destructive">{err("counterpartyId")}</p>
              )}
            </div>
          )}

          {kind === "ADJUSTMENT" && (
            <div className="space-y-2">
              <Label htmlFor="man-reason">{t.reason}</Label>
              <Textarea id="man-reason" name="reason" rows={2} />
              <p className="text-sm text-muted-foreground">{t.reasonHint}</p>
              {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="man-note">{t.note}</Label>
            <Textarea id="man-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 5: Mount it on the account page**

In `app/(app)/banking/[id]/page.tsx`:

Add the imports:

```tsx
import { ManualTxnDialog } from "@/modules/banking/components/manual-txn-dialog";
import { getCounterpartyOptions } from "@/modules/banking/queries";
```

After the existing `canArchive` line, add:

```tsx
  const canManualEntry = can(user, "banking:manual-entry");
  const canAdjust = can(user, "banking:adjust");
  // Only fetched when a control that needs it will actually render.
  const counterparties =
    canManualEntry || canAdjust ? await getCounterpartyOptions() : [];
```

As the **first** element inside `PageHeader`'s `actions={<>…</>}` fragment, add:

```tsx
            {(canManualEntry || canAdjust) && (
              <ManualTxnDialog
                accountId={record.id}
                counterparties={counterparties}
                canManualEntry={canManualEntry}
                canAdjust={canAdjust}
              />
            )}
```

And pass the reversal permission to the columns:

```tsx
            columns={transactionColumns({
              showAccount: false,
              canReverse: canManualEntry || canAdjust,
            })}
```

- [ ] **Step 6: Verify**

```bash
pnpm exec tsc --noEmit && pnpm lint && pnpm test
```

Expected: clean, all tests pass. If `getCounterpartyOptions` returns a shape other than `{ id, code, name }`, adapt `CounterpartyOption` to it rather than reshaping the query.

- [ ] **Step 7: Manual check**

```bash
pnpm dev
```

At `/banking/<id>`: "Add transaction" appears in the header. Post a starting balance on a zero-opening account; the row shows a **Manual** badge and the running balance updates. Post an adjustment; confirm the reason shows as the description. Reverse the adjustment; confirm the original goes struck-through with a **Reversed** badge and the new row carries **Reverses PV-xxxx**. Confirm the reverse control does **not** appear on a document-backed row.

- [ ] **Step 8: Commit**

```bash
git add modules/banking "app/(app)/banking/[id]/page.tsx" && git commit -m "feat(banking): manual transaction dialog, manual/reversed markers and in-row reversal"
```

---

## Task 11: The third-party opening-balance dialog

**Files:**
- Create: `modules/banking/components/party-opening-dialog.tsx`
- Modify: `app/(app)/third-parties/[id]/page.tsx`

**Interfaces:**
- Consumes: `postPartyOpeningAction` (Task 8), `dict.banking.manual` (Task 9), `CURRENCIES` from `@/lib/currencies`.
- Produces: `<PartyOpeningDialog partyId />`

It lives in `modules/banking/components/` even though it renders on a third-party page, because it writes to the credit ledger and the credit ledger is banking — the same reason `getPartyStatement` enforces `banking:read`.

- [ ] **Step 1: Create the dialog**

Create `modules/banking/components/party-opening-dialog.tsx`:

```tsx
"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { CURRENCIES } from "@/lib/currencies";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { postPartyOpeningAction, type DialogFormState } from "../actions";

/**
 * A party's starting position (رصيد أول المدة).
 *
 * Its own entry point on the third-party page rather than a fifth kind in the
 * account dialog: no cash moves, so it has no business on a bank account screen.
 * One per (party, currency, direction) — enforced by the service against the
 * ledger, not here.
 */
export function PartyOpeningDialog({ partyId }: { partyId: string }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    postPartyOpeningAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.partySuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.partySuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {t.partyTrigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.partyTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="counterpartyId" value={partyId} />
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="po-amount">{t.amount}</Label>
              <Input
                id="po-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="po-date">{t.date}</Label>
              <Input id="po-date" name="date" type="date" />
              {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="po-currency">{t.currency}</Label>
              <Select id="po-currency" name="currency" defaultValue="LYD">
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </Select>
              {err("currency") && <p className="text-sm text-destructive">{err("currency")}</p>}
            </div>
            <div className="space-y-2">
              {/* An obligation is a POSITION: the amount is a magnitude and this
                  is which way it is owed. Never a sign on the amount. */}
              <Label htmlFor="po-direction">{t.direction}</Label>
              <Select id="po-direction" name="direction" defaultValue="RECEIVABLE">
                <option value="RECEIVABLE">{t.directions.RECEIVABLE}</option>
                <option value="PAYABLE">{t.directions.PAYABLE}</option>
              </Select>
              {err("direction") && <p className="text-sm text-destructive">{err("direction")}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="po-note">{t.note}</Label>
            <Textarea id="po-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
```

- [ ] **Step 2: Mount it on the third-party page**

In `app/(app)/third-parties/[id]/page.tsx`:

Add the import:

```tsx
import { PartyOpeningDialog } from "@/modules/banking/components/party-opening-dialog";
```

After the existing `canReadCredit` line, add:

```tsx
  const canSetOpening = canReadCredit && can(user, "banking:manual-entry");
```

As the **first** element inside `PageHeader`'s `actions={<>…</>}` fragment, add:

```tsx
            {canSetOpening && <PartyOpeningDialog partyId={record.id} />}
```

- [ ] **Step 3: Verify**

```bash
pnpm exec tsc --noEmit && pnpm lint && pnpm test
```

Expected: clean, all tests pass.

- [ ] **Step 4: Manual check**

```bash
pnpm dev
```

At `/third-parties/<id>`: "Set opening balance" appears in the header. Post 3,000 LYD RECEIVABLE dated before any existing entry, then open `?tab=statement`. Confirm it is the **first line** of the RECEIVABLE/LYD block, carries no document link, and the block's running balance and closing figure both account for it. Try posting a second one for the same currency and direction — the dialog must show the `OPENING_EXISTS` message.

- [ ] **Step 5: Commit**

```bash
git add modules/banking/components/party-opening-dialog.tsx "app/(app)/third-parties/[id]/page.tsx" && git commit -m "feat(third-parties): set a party's opening balance from its detail page"
```

---

## Task 12: Final verification against the spec

**Files:** none modified — this is the gate before merging.

- [ ] **Step 1: Full suite, lint and type check**

```bash
pnpm test && pnpm lint && pnpm exec tsc --noEmit
```

Expected: all clean.

- [ ] **Step 2: Confirm every §4.10 test exists**

```bash
pnpm vitest run tests/banking/manual.test.ts tests/banking/manual-reversal.test.ts --reporter=verbose
```

Walk the reporter output against spec §4.10 and tick each of the nineteen:

| # | Requirement | Test |
|---|---|---|
| 1 | Each kind posts exactly its own rows | "posts a starting balance as one OPENING row and nothing else", "posts a receipt's cash and credit legs…", "posts a payment against a PAYABLE", "posts an adjustment with its reason…" |
| 2 | Receipt is atomic | "rolls both legs back when the credit leg fails" |
| 3 | Settlement over the remainder rejected | "rejects a settlement that exceeds the non-invoice remainder" |
| 4 | Starting balance dated too late rejected | "rejects a starting balance dated after an existing row" |
| 5 | Second starting balance rejected | "rejects a second starting balance on the same account" |
| 6 | Blank adjustment reason rejected | zod `reason.min(1)` — assert via the action, or accept the schema-level guarantee (see Step 3) |
| 7 | Party OPENING is the statement's first line | "appears as the first statement line with the right running balance" |
| 8 | Adjustments absent from reporting | "keeps adjustments and opening balances out of cash-flow reporting" |
| 9 | Permissions enforced independently | "enforces banking:manual-entry and banking:adjust independently" |
| 10 | Reversal undoes both legs, repoints cashTxnId | "undoes both legs of a receipt and repoints cashTxnId…" |
| 11 | Double reversal / reversing a reversal rejected | "rejects reversing the same row twice, and reversing a reversal" |
| 12 | Non-manual row rejected | "rejects reversing a non-manual row" |
| 13 | Credit entry with cashTxnId rejected | "refuses to reverse a credit entry that carries a cashTxnId" |
| 14 | Standalone party OPENING reversible | "reverses a standalone party OPENING entry directly" |
| 15 | Overdraft inheritance | "blocks reversing a receipt whose cash is gone, but not a starting balance" |
| 16 | Reversal dated before original rejected | "rejects a reversal dated before the original" |
| 17 | Pair nets to zero in reporting | "nets an original and its reversal to zero in cash-flow reporting" |
| 18 | New opening after reversing one | "lets a corrected starting balance be posted after reversing a wrong one" |
| 19 | Reversal permission derived from the row | "derives the permission from the row being reversed" |

- [ ] **Step 3: Add the missing §4.10.6 test**

Append to `describe("postManualTransaction", …)` in `tests/banking/manual.test.ts`, importing `manualTxnInputSchema` from `@/modules/banking/schema`:

```ts
    it("rejects an adjustment with a blank reason", () => {
      const parsed = manualTxnInputSchema.safeParse({
        kind: "ADJUSTMENT", accountId: "acc", sign: "out", amount: "20", reason: "   ",
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error!.issues[0].message).toBe("REQUIRED");
    });
```

Run it:

```bash
pnpm vitest run tests/banking/manual.test.ts -t "blank reason"
```

Expected: PASS.

- [ ] **Step 4: Confirm the out-of-scope boundaries hold (§5)**

```bash
grep -rn "accountTransaction.update\|accountTransaction.delete\|creditEntry.update\|creditEntry.delete" modules --include=*.ts
```

Expected: hits **only** in `modules/banking/manual.ts`, and only the two `update` calls that set `reversalOfId` on a row this same transaction just created. No update touches a pre-existing row; no delete exists anywhere.

- [ ] **Step 5: Commit and open the PR**

```bash
git add tests/banking/manual.test.ts && git commit -m "test(banking): cover the blank-adjustment-reason rejection"
```

PR body should state what §5 puts out of scope, because those are what the client will test first: no editing a row, ever; no deleting a row; no manual entry into a closed period (period closing does not exist yet); adjustments always look like adjustments. And §6: bulk CSV import over the same `postManualTransaction` entry point is the natural follow-up, explicitly not designed now.
