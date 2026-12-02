# The books

How the journal works. Checked against the code on 2026-12-02.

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
| 2200 | أرصدة العملاء الدائنة | Customer credit |
| 2300 | قروض مستلمة | Loans taken |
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

## What is in the journal today

Nothing yet. This part of the system is built and waiting. Entries begin with
the posting rules in Phase 2, which write an entry for each sale, purchase and
payment. They stay hidden until Phase 4 brings the screens.
