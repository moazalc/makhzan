# Makhzan on one page

Read this before changing anything that touches money. Read from the code on 2026-12-29.

## The layers

**Page** → **action** (checks the form) → **service** (one database transaction) →
**one of three posting functions** → **books**.

| Ledger | Holds | The only way in |
|---|---|---|
| Cash | each account's balance, in its own currency, and what it cost in dollars | `postTransaction` |
| Debt | per party, per currency: *they owe us* / *we owe them* | `postCreditEntry` |
| Stock | quantity per part per warehouse | `applyMovement` (product import writes its own opening rows) |
| Books | debits and credits, in dollars | `postSource`, from the rules in `lib/ledger/rules` |

A page never changes a balance itself. A new feature must not either.

## What every action does

"Dollars" means the company's main currency.

| Action | Cash | Debt | Stock | Debit | Credit |
|---|---|---|---|---|---|
| Order (sale or purchase) | | | reserved only (sale) | | |
| Issue a sale invoice | | they owe ↑ | | Receivables | Sales, tax |
| Deliver | | | out | Cost of goods sold | Stock |
| Customer pays | in | they owe ↓ | | Cash | Receivables |
| Counter sale | in | up and down at once | out | the three above, in one go | |
| Late discount | | they owe ↓ | | Sales discounts | Receivables |
| Sale return | | they owe ↓, or we owe them | in, if kept | Sales returns, stock | Receivables, cost |
| Refund to a customer | out | we owe ↓ | | Customer credit | Cash |
| Issue a supplier invoice | | we owe ↑ | | Goods in transit, tax | Payables |
| Freight and customs | | | raises cost | Goods in transit | Landed costs to pay |
| Receive goods | | | in, new average cost | Stock | Goods in transit |
| Pay a supplier | out | we owe ↓ | | Payables | Cash |
| Pay freight | out | or we owe the supplier | | Landed costs to pay | Cash or payables |
| Purchase return | | we owe ↓, or they owe us | out | Payables | Stock |
| Record an expense | | | | Expense | Expenses to pay |
| Pay an expense | out | | | Expenses to pay | Cash |
| Payslip | | | | Salaries | Salaries to pay |
| Pay a salary | out | advance ↓ | | Salaries to pay | Cash, advances |
| Salary advance | out | advance ↑ | | Salary advances | Cash |
| Loan given / taken | out / in | they owe / we owe ↑ | | Loans given / cash | Cash / loans taken |
| Transfer | out and in | | | Cash (to) | Cash (from) |
| Exchange | out and in | | | Cash (to) | Cash (from), gain or loss |
| Settlement | | both sides ↓ | | Payables | Receivables |
| Owner puts in / takes out | in / out | | | Cash / drawings | Capital / cash |
| Stock correction | | | in or out | Stock or differences | the other one |

Any gap between the rate a debt was booked at and the rate it was paid at goes to
**Exchange gain/loss**.

## Rates

1. Prices, debts, costs, profit and reports are in dollars.
2. Every currency has a **cash** and a **bank** rate, typed in Settings. Neither is tied to an account.
3. Every document or payment stores its own rate for good. A new rate never changes old records.
4. A sale or purchase can be **looked at** in dinars. The debt stays in dollars.
5. A debt is paid at the payment day's rate.
6. Dinars remember what they cost. Gain or loss counts only when they leave.

## The pages (98)

| Kind | Which | Moves money or stock? |
|---|---|---|
| Lists | customers and suppliers, products, warehouses, movements, orders, invoices, returns, receipts, landed costs, accounts, transfers, expenses, employees, payslips, loans, credit, settlements, documents | No |
| One record | the page behind each list row | Through its buttons and pop-ups |
| Sale and purchase (one shared screen) | counter sale; sale order, purchase order, and editing their drafts and invoices | Counter only; the rest are drafts |
| Other builders | deliver, receive, return, landed cost, stock transfer | Yes |
| Money forms | receive payment, pay supplier, transfer, loan, settlement; pop-ups for one payment, supplier payment, freight, refund, expense, salary, advance, repayment, manual entry | Yes |
| Plain forms | customer, product, warehouse, account, employee, user, role, categories, manufacturers | Only opening balances |
| Books | journal, chart, trial balance, months | Manual entries only |
| Read only | dashboard, reports, what's new | No |
| Settings | company, preferences, rates, numbering, users, roles, log, backups | No |

Plus 13 prints, 3 sign-in pages and the first-run setup.

## Design decisions

1. **Nothing posted is edited.** It is reversed by an opposite entry.
2. **Lock, then read, then write.** Anything that reads "what is left" locks that row first,
   so two clicks can't both use it.
3. **One rule, one place.** What is left on an invoice: `lib/invoice-remaining.ts`. Rates: `lib/fx.ts`.
   Rate box: `components/ui/rate-field.tsx`. Counter sale, sale and purchase:
   `modules/invoices/components/document-builder.tsx`. One payment against one record:
   `modules/banking/components/money-dialog.tsx`. If a screen needs a rule, import it.
4. **A missing rate stops the save.** It is never guessed as 1.
5. **Profit counts when the invoice is issued**, at the cost that day; delivery replaces it with the real cost.
6. **Counter customers can't owe.** The sale, delivery and payment save together or not at all.
7. **An order can be cancelled until its invoice is issued.** Its draft invoice goes with it.
8. **The books never block a sale** in the default mode (SHADOW). A failed entry is logged. Only a closed month refuses.
