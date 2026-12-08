# The books

How the journal works. Checked against the code on 2026-12-05.

## What a journal entry is

A journal entry is one record of money moving between accounts. It has a date,
a number like `JE-2026-000123`, and two or more lines. Each line puts an
amount on one account, either as a debit or as a credit.

The total of the debits always equals the total of the credits. That is what
makes the books add up.

## Everything is in dollars

Every line is kept in **US dollars**, so lines can be added together. Each line
also keeps what really happened: the **original amount**, its **currency** and
the **rate** used to get to dollars. A payment of 500 LYD at a rate of 5 is
stored as 100 dollars, with the 500, the LYD and the 5 beside it. Nothing is
recalculated later.

If the dollar figures miss by a fraction of a cent because of rounding, the
difference goes on the **Rounding** account, so the entry still balances. A
bigger difference is a mistake, and the entry is refused.

## The chart of accounts

These are the fixed accounts. Each bank account also gets its own cash account
(codes 1101 to 1199), and each expense category gets its own expense account
(codes 6101 to 6999). A code never changes once given. If you rename a bank
account or a category, its account is renamed too.

| Code | Arabic name | English name |
| --- | --- | --- |
| 1200 | ذمم العملاء | Receivables |
| 1300 | المخزون | Stock |
| 1310 | بضاعة في الطريق | Goods in transit |
| 1400 | سلف الموظفين | Salary advances |
| 1410 | قروض ممنوحة | Loans given |
| 2100 | ذمم الموردين | Payables |
| 2110 | تكاليف شحن مستحقة | Landed costs to pay |
| 2120 | مصروفات مستحقة | Expenses to pay |
| 2130 | رواتب مستحقة | Salaries to pay |
| 2200 | أرصدة العملاء الدائنة | Customer credit |
| 2300 | قروض مستلمة | Loans taken |
| 2400 | الضرائب | Tax |
| 3100 | رأس مال المالك | Owner's capital |
| 3200 | مسحوبات المالك | Owner's drawings |
| 3900 | أرصدة افتتاحية | Opening balances |
| 4100 | المبيعات | Sales |
| 4200 | مردودات المبيعات | Sales returns |
| 4300 | خصومات المبيعات | Sales discounts |
| 4800 | فرق سعر المصرف | Bank rate difference |
| 4810 | فروق عملة محققة | Realised FX gain/loss |
| 4820 | فروق عملة غير محققة | Unrealised FX gain/loss |
| 4990 | فروق التقريب | Rounding |
| 5100 | تكلفة البضاعة المباعة | Cost of goods sold |
| 5200 | فروقات المخزون | Stock differences |
| 5210 | فروقات الصندوق | Cash differences |
| 5220 | تسويات الديون | Debt adjustments |
| 6000 | الرواتب | Salaries |

## The three rules the database enforces

The database itself refuses to break these, whatever part of the app is
writing.

1. **An entry must balance.** Debits equal credits, and an entry cannot gain or
   lose lines after it is posted.
2. **A posted entry never changes.** It cannot be edited or deleted. To fix a
   mistake, you post a second entry that reverses it. An entry can be reversed
   once.
3. **A closed month stays closed.** Nothing can be dated in a closed month, and
   an entry's month must match its date in the business timezone.

## What each action will book

Every action below posts its entry as it happens, once the journal is
switched on (see "Watch-only mode" below). Until then the journal stays empty.

- **Issuing a sale invoice** books the sale: what the customer owes goes up
  (or their credit goes down), sales go up, and any tax goes to Tax. A
  transfer payment's bank rate gap is kept apart from sales.
- **Delivering goods** books the cost: Cost of goods sold goes up and Stock
  goes down, at the cost recorded on the delivery.
- **A customer payment** moves the money into the bank or cash account and
  clears the debt. Any rate gain or loss, and any bank rate difference, get
  their own lines, so the entry still balances to the cent.
- **A discount given afterwards** goes to Sales discounts and reduces what
  the customer owes.
- **A vendor invoice** does not touch Stock yet. The goods go to Goods in
  transit, anything that is not a product goes straight to cost, and what we
  owe the vendor goes up.
- **Receiving goods** moves them from Goods in transit into Stock. The receipt
  that completes the order clears whatever is left in transit. A difference of
  a dollar or less is rounding. A bigger one goes to Stock differences, so a
  real mismatch stays visible.
- **Landed costs** (shipping, customs) are added to Goods in transit and owed
  to the shipper. Paying them clears that debt. One entered or changed after
  goods were received books a difference entry (see "Late landed costs").
- **Returns** reverse the sale or the purchase: the debt falls, or credit
  opens if the customer had already paid. Stock comes back (or leaves) at the
  cost of the original delivery or receipt. A cash refund pays the credit out.
- **Stock corrections** (damage, loss, a recount, a manual stock-in) move Stock
  at the product's cost. The other side is Stock differences, except for
  opening stock and opening recounts, which go to Opening balances.
- **An expense** counts on its own date, paid or not: its category goes up and
  so does Expenses to pay. Paying it clears what was recorded. If the rate
  moved in between, the difference is a rate gain or loss.
- **A salary** counts in the month its payslip is for, even if the payslip is
  made later. Paying it clears Salaries to pay, with cash, by deducting an
  advance, or both.
- **A salary advance** is money the employee owes us until it is repaid or
  deducted from a salary.
- **A loan** goes to Loans given or Loans taken, and repayments clear it. A loan
  entered with no cash account is an old one, so it goes against Opening
  balances. A repayment with no cash account means the debt was dropped, so it
  goes to Debt adjustments and changes profit.
- **Moving money between our own accounts** does not change profit in one
  currency. When changing currency, the gap between the rate used and the cash
  rate goes to Bank rate difference.
- **Money received from or paid to someone by hand** clears what they owe (or
  what we owe them). Anything above that becomes credit.
- **Correcting a bank or cash balance by hand** goes to Cash differences, and
  **correcting someone's debt by hand** goes to Debt adjustments. Both change
  profit.
- **Starting balances**, for an account or a person, go to Opening balances.
- **A settlement between two parties** moves the debt from one to the other. If
  the agreed rate differs from the day's rate, the gap is a rate gain or loss.
- **Transfers between warehouses** book nothing, because the books keep one
  Stock account.

A row with no dollar figure or no cost is refused, never booked as zero.

A line that is worth less than half a cent but still holds some money (a few
dirhams of a refund, say) is kept at one cent, and the cent goes to Rounding.
That way the books never lose money that a balance still has.

## Watch-only mode

A setting called the **journal mode** decides whether actions post entries:

- **Off** (the default): nothing is posted. The app works exactly as before.
- **Shadow** (watch-only): every action posts its entry. If posting fails, the
  action still goes through, and the failure is written down so someone can fix
  it. A closed month is the one exception: an action dated in a closed month is
  refused.
- **Live** (Phase 4): a posting failure stops the action.

**Undoing things.** Undoing a discount, a transfer or a loan posts the exact
opposite of the original entry. Editing or deleting an unpaid expense or a landed
cost undoes the old entry and posts a new one from the new figures. Undoing a
hand-entered receipt or opening balance is booked from its own rows, at the
original's rate, so the two cancel exactly in dollars. Correcting an exchange
rate undoes and reposts every invoice, discount, payment and refund whose dollar
figures it changed.

**History.** Everything that happened before the journal was switched on is
replayed through the same rules, oldest first, by `pnpm db:replay:journal`.
Rows from before any dollar rate was entered are measured at the first dollar
rate ever entered. Stock that came in with no dollar cost (imported opening
stock, old corrections) is valued at the product's dollar cost at the time, the
same figure its later sales were costed at. The replay lists every figure it
filled in this way.

**The nightly check.** Every night the journal is compared with the ledgers the
app already keeps: each cash account with its bank balance, each person's
accounts with what they owe or are owed, stock with its movements, goods in
transit with what was bought and not yet received, and what is still to pay on
expenses, salaries and landed costs. It also checks that every business row has
an entry or a recorded failure. Admins see the result as a small badge on the
dashboard: "Books check: passed", or the number of problems.

## Reading the books (Phase 3a)

People with the permission "View the journal, account ledgers and trial balance"
(`books:read`) see a **Books** section with three pages. They only read; nothing
on them changes a figure.

- **Journal.** Every posted entry, newest first: its number, date, kind, the
  document it came from (with a link when the document has a page), its reason
  and its total in dollars. It can be filtered by dates, kind, document type,
  account and party, and searched by number or reason. An entry opens to its
  lines: account, debit, credit, the original amount with its currency and rate,
  and the party, product, warehouse, bank account or employee it concerns. A
  reversed entry links to the entry that reversed it, and back.
- **Accounts.** The chart of accounts, grouped into assets, liabilities, equity,
  income and expenses, with each account's balance. Cash accounts also show the
  balance in their own currency. An account opens to its **ledger**: an opening
  balance, then every line in date order with a running balance in dollars (and
  in the account's own currency for cash accounts). On accounts that hold many
  parties or currencies, such as receivables, the ledger can be narrowed to one
  party or one currency; the running balance then follows only those lines.
- **Trial balance.** For a range of whole months: each account's opening
  balance, its debits and credits in the range, and its closing balance. The
  debit and credit totals must match; if they ever do not, the page says so in
  red. It prints on the usual sheet and exports to CSV or Excel.

**How balances read.** A balance is shown as an amount and a side: مدين (debit)
or دائن (credit). Assets and expenses normally sit on the debit side; what is
owed, equity and income on the credit side. In exports a balance is a signed
number instead, debit positive, so a spreadsheet can add it up.

**The year end.** The books have no closing entries. Income and expense
accounts start each fiscal year at zero in the trial balance; what they added up
to in earlier years shows as one computed line under equity, "Prior years'
result". It is not an account and has no ledger.

**Only posted entries count.** Every entry shown is posted; no entry waits for
approval (see "Manual entry approval" in `docs/gaps.md`). While the journal mode
is OFF nothing is posted, so the pages are empty and say so.

## Manual entries and owner money (Phase 3b)

Two ways to put a figure in the books by hand. Both need a permission, and both
leave a trail in the audit log.

**Manual journal entries.** People with the permission "Post and reverse manual
journal entries, and add or rename accounts" (`journal:manual`) also need
`books:read`. They get a **New entry** button on the Journal page.

- An entry has a date (not in the future; empty means now), a reason (required)
  and at least two lines. Each line is an account, a side (debit or credit), an
  amount and a currency: USD, LYD or AED.
- A USD line has rate 1. For LYD and AED the rate box is units of that currency
  per dollar, and starts at the cash rate on the entry's date. You can change it.
  The dollar value of a line is the amount divided by the rate, rounded to
  cents.
- The form shows the gap between debits and credits in dollars, and Save stays
  off while the gap is bigger than half a cent per line. A smaller gap, from
  rounding, is posted to the Rounding account.
- Which accounts can be picked: every account that is not a control account.
  Control accounts (receivables, payables, inventory and the like) hold parties,
  products and warehouses, which a manual line cannot name, so the server refuses
  them even if a form sends one.
- An entry posts at once as a "Manual entry" (`قيد يدوي`). There is no approval
  step. It is refused while the journal mode is OFF, and it cannot be dated in a
  closed month.
- **Reverse.** The entry's page has a Reverse button, with a required reason. It
  posts a mirror entry dated now and links the two. Only a manual entry that is
  posted and not yet reversed can be reversed. An automatic entry cannot, and a
  reversal cannot be reversed. To correct a mistake, reverse and post again.

**Your own accounts.** The same permission adds accounts on the Accounts page.
A user account has a type and a code inside a range for that type: assets
1500-1999, liabilities 2500-2999, equity 3300-3899, income 4400-4799, expenses
7000-7999. The form suggests the next free code. Type and code cannot change
later. The Arabic and English names can be renamed from the account's ledger.
There is no delete. System, cash and expense-category accounts cannot be renamed
here. A user account shows on the chart with a small mark, even before it has a
line.

**Owner money.** On a bank account, "Add transaction" has two new kinds: owner
deposit (`إيداع المالك`) and owner withdrawal (`سحب المالك`). They work like any
hand-entered row: amount, date, reference and note, and the permission
`banking:manual-entry`. A withdrawal bigger than the balance is refused.

- A deposit debits the cash account and credits owner's capital. A withdrawal
  debits owner's drawings and credits the cash account.
- The cash flow figure counts them, because the money moved. Profit never does:
  they land on equity accounts.
- Undoing one uses the existing reversal of a hand-entered row, which posts the
  mirror lines, so owner's capital or drawings nets to zero. As with any
  hand-entered bank row, undoing a deposit after a later withdrawal can be
  refused by the overdraft guard when the balance no longer covers it.
- Unlike manual entries, owner money works in every journal mode, like the rest
  of banking. With the mode OFF the bank row is saved and nothing is journaled;
  in SHADOW a failure to post is recorded, not raised.
- There is one owner. Splitting capital between partners is in `docs/gaps.md`.

## Closing a month and revaluation (Phase 3c)

Closing a month locks it. After that nothing can be posted into it. The
permission "Close accounting months" (`books:close`) is needed, plus
`books:read` to see the page. The Administrator role gets it at re-seed.
Reopening is for the super admin only.

**The Periods page.** `/books/periods` (Books, then Periods) lists one row per
month, from the first month that has a journal entry up to last month. Each row
shows Open or Closed, who closed it and when, and the revaluation entry with a
link. Months close in order: only the oldest open month that has ended shows a
**Review** link. A note shows at the top when the journal mode is OFF. Every
month up to the newest closed one counts as closed, even one that never had a
close of its own (a month before the first close, say).

**The close review.** Review opens `/books/periods/[month]`. It shows each check
with pass or fail, the revaluation preview, and a **Close month** button that
asks first. The button stays off until every check passes. The checks, all
automatic:

1. The journal mode is SHADOW or LIVE, not OFF.
2. The month has ended (it is before the current month in the business
   timezone).
3. It is not already closed.
4. Every earlier month, back to the first journal month, is closed.
5. No journal failure is waiting, of any date.
6. Every nightly journal check passes. They run live inside the close.
7. A cash rate exists at the month's last moment for every currency that needs
   revaluing.

An empty month closes like any other. If a check fails, the review says which
one and why. The titles of failing journal checks show in English in the Arabic
screen; the reason line is translated.

**Revaluation.** Dinar and dirham balances are held in their own currency but
the books count dollars, so a rate move changes what they are worth. At close,
the app compares, for every money line group, the dollars on the books with the
held amount at the month-end rate. The groups are cash accounts, receivables,
customer credit, payables, loans given and taken, salary advances, salaries to
pay, expenses to pay and landed costs to pay, split by party, employee, bank
account and currency. The difference is posted as one entry of kind **Month-end
revaluation**, dated the month's last moment, with the other side on the
unrealised exchange account.

- The lines hold amount 0 in their currency: only the dollars move. This is the
  one place the books allow a zero amount.
- The entry is reversed straight away, dated the 1st of the next month. The next close compares against the books including earlier
  revaluations, so it only posts what is still missing.
- Closing again after a reopen posts only the change.
- The rate is the cash rate at the end of the month's last day (UTC). The
  preview on the review page shows every line and the total before you close;
  it does not show the rate.

**Reopening.** The newest closed month shows **Reopen** to super admins. It asks
for a reason, which goes in the audit log, and it asks before it acts. Only the
newest closed month can be reopened, so earlier ones stay locked. The
revaluation entry stays in the journal, and the next close adjusts for it.

**What a closed month refuses.** A new document dated in a closed month is
refused, in every module, with the message "That month is closed in the books.
Pick a date in an open month, or ask the owner to reopen it." So is a document
dated in any month before the newest closed one, and an edit that moves an
expense's or a landed cost's date into a closed month. Things that reach
back into an old month move to the first open month instead of failing:

- Undoing something (deleting an expense, reversing a loan, undoing a transfer
  or a discount, deleting a landed cost) books the reversal on the 1st of the
  first open month.
- A repost after a correction (a rate fix, or editing an old document while
  keeping its date) does the same.
- A late discount on an invoice does the same.

Everything else keeps its own date, which is why a closed month cannot be
changed by posting a new document into it.

## Late landed costs (Phase 3d)

A shipping or customs bill often arrives after the goods have come in. Before
3d the app locked landed costs once a receipt existed. Now they can be added,
edited and deleted at any time, and the books follow.

**The rules the screens follow.**

- A cost entered after a receipt is dated **today**. The form shows the date
  read-only. Editing one later keeps the date it already has.
- Nothing is locked any more, but a landed cost with any payment on it still
  cannot be edited or deleted.
- After a receipt, the change needs dollar figures: the purchase invoice and
  every line of the cost must have a USD amount. Otherwise the app refuses with
  "Add the dollar rate first" style wording (`LANDED_COST_NO_USD`). Before any
  receipt, a cost with no dollar rate is still accepted as before.
- A received order shows a short banner on the landed cost form saying the
  change will adjust stock cost and the books today.

**Where the money goes: the three places.** Only the change is booked, as a
difference: a new cost books its whole amount, an edit books new minus old, a
delete books the old amount back. The difference is shared across the products
in proportion to what each was worth on the order, then each product's share is
split in three:

1. **Stock** - the part that belongs to goods still on hand. The product's
   dollar cost goes up (or down) by that part spread over the stock.
2. **Cost of goods sold** - the part that belongs to goods already sold.
3. **Goods in transit** - what is still on the way, when the order is not fully
   received. It stays there and the next receipt picks it up. When the order is
   fully received, whatever is left over (the share of free-text lines, plus
   cent rounding) is cleared at once: a dollar or less goes to Rounding, more
   goes to Stock differences.

**Oldest sold first.** For each product, the quantity received so far is
compared with today's stock across all warehouses. The stock is assumed to be
the newest goods, so what has left is the oldest. Example: 10 received, 4 on
hand today, so 6 are counted as sold. Six tenths of that product's share goes to
cost of goods sold and four tenths to stock.

A cost cut can never push a product's dollar cost below zero: whatever would
take it under goes to cost of goods sold instead. With nothing on hand, or with
no dollar cost on the product yet, the whole share goes to cost of goods sold.
A landed cost change and a receipt on the same invoice wait for each other, so
they never run at the same moment.

**One journal entry per change.** It has the source "Landed cost adjustment"
(Arabic: تسوية تكلفة شحن) and is dated today, so it posts like any new document
even when the original cost sits in a closed month. Each change also leaves a
row on the landed cost page (the adjustments table) showing the date, the kind
of change, the product, the quantity received, the quantity on hand, and the
dollar amounts that went to stock and to cost of goods sold. These rows
are never edited or deleted. In the journal, the entry links to its landed cost,
or to the purchase invoice if the landed cost was deleted.

**Only the dollar cost moves.** The dinar cost of the product, the stock
movements, receipts and the margins of past invoices are not touched. See
`docs/gaps.md`, "Books 3d".

**Nightly checks.** The goods-in-transit and stock checks count a landed cost as
it stood before each receipt and then add the adjustments, so a late cost does
not show as a mismatch.
