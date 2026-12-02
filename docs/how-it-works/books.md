# The books

How the journal works. Checked against the code on 2026-12-03.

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

The rules below are written and tested, but **nothing uses them yet**. They
are switched on in Phase 2d, first in a watch-only mode that checks them
against real data without ever blocking a sale. Until then the journal stays
empty.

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
  to the shipper. Paying them clears that debt.
- **Returns** reverse the sale or the purchase: the debt falls, or credit
  opens if the customer had already paid. Stock comes back (or leaves) at the
  cost of the original delivery or receipt. A cash refund pays the credit out.
- **Stock corrections** (damage, loss, a recount, a manual stock-in) move Stock
  at the product's cost. The other side is Stock differences, except for
  opening stock and opening recounts, which go to Opening balances.
- **Transfers between warehouses** book nothing, because the books keep one
  Stock account.

A row with no dollar figure or no cost is refused, never booked as zero.
