# Full audit: appendix

Facts behind the [audit plan](2026-12-29-full-audit-design.md), read from the code at
`536b038` on 2026-12-29. Suggestions are for approval in phase 3; nothing is decided.

- **Tested** means run against the real services. Everything else was read, not run.
- "Menu" means the sidebar. "List" means reached by a button or a row on that list.

## 1. Pages

98 app pages, 13 prints, 3 sign-in pages, 1 setup page, plus 12 API routes.
**Merge** marks the 15 pages that would go; their content moves.

### Dashboard and general (5 app pages)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/` | Sales, margin, cash, debts, work list | Menu | Keep. Add exchange gain/loss. Remove the 4 repeated settings links from its menu |
| `/documents` | Every uploaded file | Menu | Keep. Its two extra menu entries are filters |
| `/profile` | Own account and password | User menu | Keep |
| `/whats-new` | Release notes | Top bar | Keep |
| `/reports` | Report cards | Menu | Keep |

### Reports (1 page, 4 reports)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/reports/[key]` | Sales & margin, exchange gain/loss, aging, stock value | Menu, dashboard | Keep. Explain an empty exchange report |

### Customers and suppliers (4)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/third-parties` | List with balances | Menu | Keep. "Customers", "Vendors" and "Archived" are filters, not menu entries |
| `/third-parties/[id]` | Overview, invoices, statement | List | Keep |
| `/third-parties/new`, `/[id]/edit` | Form | Menu, list | Keep. Remove the currency box |

### Products and stock (14)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/products`, `/products/[id]` | List and detail | Menu | Keep |
| `/products/new`, `/[id]/edit` | Form | Menu, list | Keep. The currency box should have gone with the main-currency work |
| `/products/import` | Excel import | Menu | Keep. It also has a currency column |
| `/products/pricing` | Reprice from cost | Menu | Keep |
| `/products/categories` | Category tree | Menu | Keep, with manufacturers as a second tab |
| `/products/manufacturers` | Brands | Menu | **Merge** into categories |
| `/products/warehouses`, `/[id]` | List and detail | Menu | Keep |
| `/products/warehouses/new` | Small form | List | **Merge**: pop-up |
| `/products/warehouses/[id]/edit` | Small form | List | **Merge**: pop-up |
| `/products/warehouses/movements` | All stock movements | Menu | Keep: the only view across warehouses |
| `/products/warehouses/transfers/new` | Move stock | Menu | Keep |

### Sales (12)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/invoices/counter` | Counter sale | Menu | Keep |
| `/invoices/orders`, `/new`, `/[id]`, `/[id]/edit` | Sale orders | Menu | Keep |
| `/invoices`, `/[id]`, `/[id]/edit` | Invoices | Menu | Keep |
| `/invoices/[id]/deliver`, `/[id]/credit` | Deliver, return | Invoice | Keep |
| `/invoices/credit-notes` | Sale returns | Menu | Keep as one Returns page, with a sales/purchases switch |
| `/invoices/payments/new` | Receive a payment | Menu, customer | Keep as one Payment page. Same form as "Pay vendor" |

### Purchases (17)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/invoices/purchases/orders`, `/new`, `/[id]`, `/[id]/edit`, `/[id]/receive` | Purchase orders and receiving | Menu | Keep |
| `/invoices/purchases`, `/[id]`, `/[id]/edit`, `/[id]/credit` | Supplier invoices | Menu | Keep |
| `/invoices/purchases/credit-notes` | Purchase returns | Menu | **Merge** into Returns |
| `/invoices/purchases/payments/new` | Pay a supplier | Menu, supplier | **Merge** into Payment |
| `/invoices/purchases/receipts` | All receipts | Menu | **Merge**: a tab on purchase orders |
| `/invoices/purchases/receipts/[id]` | One receipt | List, order | Keep |
| `/invoices/purchases/landed-costs`, `/[id]` | Freight and customs | Menu | Keep |
| `/invoices/purchases/[id]/landed-costs/new`, `/[costId]/edit` | Form | Invoice | Keep |

### Banking (23)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/banking`, `/banking/[id]` | Accounts and one account | Menu | Keep |
| `/banking/new` | Small form | Menu | **Merge**: pop-up |
| `/banking/[id]/edit` | Small form | Account | **Merge**: pop-up. Lock the currency once there are movements |
| `/banking/transfers`, `/new`, `/[id]` | Transfers and exchange | Menu | Keep. Show the gain or loss |
| `/banking/expenses`, `/[id]` | Expenses | Menu | Keep |
| `/banking/expenses/categories` | Expense types | Menu | **Merge**: a tab on expenses |
| `/banking/employees`, `/[id]` | Staff | Menu | Keep |
| `/banking/employees/new` | Small form | List | **Merge**: pop-up |
| `/banking/employees/[id]/edit` | Small form | Employee | **Merge**: pop-up |
| `/banking/payslips` | All payslips | Menu | **Merge**: a tab on employees |
| `/banking/payslips/[id]` | One payslip | List | Keep |
| `/banking/loans`, `/[id]` | Loans | Menu | Keep |
| `/banking/loans/new` | Small form | List | **Merge**: pop-up |
| `/banking/credit` | Balances per party | Menu, dashboard | **Merge** into customers and suppliers, which already show balances |
| `/banking/settlements`, `/new`, `/[id]` | Debt moved between parties | Menu | Keep |

### Books (9)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/books` | Opens the journal | Menu | Keep: a redirect, not a screen |
| `/books/journal`, `/new`, `/[id]` | Journal | Menu | Keep, for an accountant |
| `/books/accounts`, `/[id]` | Chart and one account | Menu | Keep |
| `/books/trial-balance` | Trial balance | Menu | Keep |
| `/books/periods`, `/[period]` | Month close | Menu | Keep |

### Settings (13)

| Page | Purpose | Reached from | Suggestion |
|---|---|---|---|
| `/settings` | Cards | User menu | Keep |
| `/settings/company`, `/preferences`, `/exchange-rates` | Company, rules, rates | Menu | Keep |
| `/settings/numbering` | Document numbers | Menu | **Merge**: a tab on preferences |
| `/settings/users`, `/new`, `/[id]` | Users | Menu | Keep |
| `/settings/roles`, `/new`, `/[id]` | Roles | Menu | Keep |
| `/settings/audit`, `/settings/backups` | Log, backups | Menu | Keep |

### Prints, sign-in and setup: keep all

- **Prints:** invoice, purchase invoice, order (sale and purchase), delivery, receipt,
  stock transfer, voucher, payslip, statement, any report, trial balance, count sheet,
  reorder list.
- **Sign-in:** login, forgot password, reset password. **Setup:** `/setup`.
- **API routes:** sign-in, backups, export, files (3), import (3), print, public logo, search.
  There are 23 exports besides the reports.

### The 15 merges

Manufacturers; warehouse new and edit; purchase returns; pay supplier; receipts list; account
new and edit; expense categories; employee new and edit; payslips list; new loan; credit;
numbering.

## 2. Workflows

| Workflow | How it runs today | Old design still showing, or to check |
|---|---|---|
| Counter sale | Pick shelf and account, add parts, one button. Sold in dollars. Dinars at one editable rate, rounded by up to 1% | The rate appears late, and there is no choice of cash or bank rate |
| Sale on order | Order, invoice, validate, deliver, pay. Opens in the main currency | Customer currency is ignored |
| Return | From the invoice, at the invoice's rate. Refund at the return's rate | Gap on record: refunding a dollar sale that was paid in dinars. Retest against the new design |
| Purchase | Order, supplier invoice, receive, pay. Any enabled currency | Opens in the supplier's currency. A dinar order creates a dinar debt; it must be saved in dollars |
| Landed cost | Per line, own currency and rate, spread over the shipment. Can be added late | A late cost doesn't reach Sales & margin. No delete button. Goods returned to the supplier still count as received |
| Payment | One rate box when currencies differ. One invoice or many | No choice of cash or bank rate |
| Exchange | Amount given and amount received. Works out gain or loss | **Tested.** Never shown on the screen or the transfer page. Dinars moved between accounts keep their dollar worth, as intended |
| Credit | A balance per party, currency and side | New dinar opening balances are accepted (**tested**). Kept credit can't pay an invoice |
| Stock | Every movement recorded. Cost is one dollar average | Imported opening stock has no dollar cost on its movement |
| Payroll | Employee currency, payslip, payment, advance | Dinar salaries are intended. Check the dollar cost |
| Expenses | Recorded in the account's currency, then paid | Check paying later at another rate |
| Reports | Four reports, in the main currency | The exchange report depends on the books being on |
| Books | Entries post by themselves in SHADOW: a failed entry is logged and the sale still goes through | New installations start OFF, and setup doesn't change that |

Other leftovers seen:

- Unused wording about cash and bank rates, for example "Transfer needs today's bank rate".
- A message that says "US dollars" whatever the main currency is.
- Database defaults of LYD on accounts, employees and products. The forms override them.
- The old rate columns are still read to print and return old bank-rate sales. Stage 6 must
  not drop those.

## 3. Where each number comes from

The risk is one fact worked out in two places. These are the pairs to compare.

| Number | Main source | Also shown from | How it is proven |
|---|---|---|---|
| Sales, cost, profit | Invoice lines with their saved cost (`runSalesMargin`) | Dashboard, the same code. Books, from the journal | Sheet, then report against dashboard against journal |
| Cash | Balance saved on the account | Its movements. Journal | Add up the movements. The nightly check does this too |
| What dinars cost | Saved on the account | Each movement. Journal | Sheet, movement by movement |
| Exchange gain/loss | Journal (report and card) | Account movements. Invoice payments. Settlements | Sheet, then report against account pages |
| Money owed | Party balance | Statement. Aging and "late", which read open invoices only | Sheet. The two may differ, for example on kept credit, and the page must say why |
| Stock quantity | Saved per shelf | Movements | Add up the movements |
| Stock value | Quantity × average cost now | Warehouses, report, journal | Sheet, then all three |
| Expenses | Expense records | Sales & margin card, journal | Sheet |
| Cash in and out | Movements this month | Account page | Sheet |
| Printed and exported figures | The page's own queries | | Compare the text of each with the sheet |

Suspected, to confirm in phase 1:

- **"This month" has two meanings.** Sales use the company's timezone. Cash flow and expenses
  use the server's, so they can disagree around the first of the month.
- **Stock value for a past date** seems to use today's quantities.

Checks that exist already and will be reused: 7 on the ledgers and 6 on the journal, run
nightly. They prove the app agrees with itself, not that the answer is right. The example
company covers that part.

## 4. What the example company must include

- Rates that change: cash 7, then 7.3, then 6.9, with a different bank rate.
- Two purchases in dollars, one viewed in dinars at a rate, with freight added before and after receiving.
- Counter sales paid in dollars, dinar cash and by transfer, one with rounding.
- A credit sale paid in three dinar parts at three rates, one overpaid.
- A late discount, a partial return and a full refund.
- Exchanges both ways, one with a gain and one with a loss, and one undone.
- Rent paid later at another rate, a dinar salary with an advance, a loan and a settlement.
- An old dinar debt, a stock transfer, a stock correction, an archived account.
- Movements late on the last night of a month.
