# Full audit: every number, every workflow, every page

Date: 2026-12-29. Status: **approved; phases 1 and 2 done 2026-12-29** ([findings](../../audit/findings.md)). Phase 3 waits for your go-ahead.

The page-by-page list, the workflow map and the number sources are in the
[appendix](2026-12-29-full-audit-appendix.md).

## Your three examples

### 1. Customers can still be registered in LYD: a leftover

- The customer form still has a currency box, and it offers LYD.
- **For a customer it does nothing.** A new sale order ignores it and opens in dollars.
  It only shows on the customer's page.
- **For a supplier it still works.** It picks the currency a new purchase order opens in.
- A dinar debt can still be created in other ways: a party's opening balance or
  adjustment, and a purchase order in dinars.

**Decided:** remove the box for everyone. Suppliers are always dealt with in dollars. Dinar
opening balances stay possible only for real old debts.

**Buying.** You buy in dollars, and keep the rate and the dinar figure on the screen. Today,
picking LYD on a purchase order saves the order in dinars and leaves a **dinar debt** to the
supplier. The screen will look the same, but the order and the debt will be saved in dollars,
with the rate and the dinar figure kept beside them.

### 2. The sale doesn't ask cash or bank rate: it was removed on purpose

- The app now holds **one rate per currency**. The old bank rates are kept as history,
  and nothing new uses them.
- The 28 December design records this as your decision (R5), because two rates were
  confusing. You now expect the question, so R5 is replaced by the decision below.
- **Counter sale:** the rate box appears only after you pick a dinar account and add a
  part. It fills in the latest rate, and you can change it.
- **Invoice:** a named customer's invoice is in dollars, so it asks for no rate.
- **Payment:** the box appears when the account is in dinars, with the same single rate.

**Decided:** the cash rate and the bank rate both come back. They are two named rates to
choose from, and have nothing to do with the account or its type.

- Settings › Exchange rates holds both.
- Every rate box shows both, for example **Cash 7** and **Bank 7.5**. One tap fills in the
  rate, and it can still be typed over. It starts on Cash.
- The transaction stores the rate used, which of the two it was, and its dinar and dollar
  amounts, as account pages already show.
- Where the app needs one rate for "worth today", it uses the cash rate.

### 3. Where exchange gain/loss goes: it is recorded, but hard to find

It is worked out when dinars leave an account, and posted in the books to "Exchange
gain/loss" (account 4810). You can see it in three places:

- the gain/loss column on a dinar account's page;
- Reports › Exchange gain/loss;
- a card on Sales & margin, only when the figure isn't zero.

What is wrong:

- **The exchange itself never shows its gain or loss**, before or after saving. That is
  the first place anyone would look.
- **The dashboard doesn't show it.**
- **The report is empty, with no explanation, when the books are switched off.** New
  installations start with them off, and the setup screen doesn't switch them on. The
  trial script does.

**Recommendation:** show it on the exchange screen, the transfer page and the dashboard.
Switch the books on during setup, and say so in the report whenever they are off.

## What I tested

I ran a small company through the real code, in a separate database that I then deleted:
two counter sales (one at 7, one at 7.5), two exchanges and one rent payment.

**With the books on, the figures I checked matched the ones I worked out by hand:** sales
$300, cost $150, profit $150, exchange gain $5.14, and the balance of each account.

**With the books off,** the account rows still held the $5.14, but the report was empty.

It also turned up two ways to get wrong money. Both are allowed by the screens:

| Problem | What happened |
|---|---|
| An account's currency can be changed while it holds money | 350 LYD became **$350**, and total cash rose by $300 |
| An account that still holds money can be archived | Its 350 LYD left the cash total, and its movements left the dashboard's cash in and out |

## Why 3,177 passing tests missed this

- The test that opens every page checks **which currency** is shown, not whether the
  **amount** is right.
- It also skips the choices inside dropdowns, so it never saw LYD on the customer form.
- No test compares one known company across every page, report, print and export.

## How the audit works

I considered three ways:

1. **Page by page.** Simple, but it can't tell when two pages disagree.
2. **From known answers (recommended).** Build one example company with the right answers
   worked out by hand, then compare every page with them.
3. **Fix only what people report.** Quick, but it leaves you in the same position.

**The example company** has about 30 transactions covering every workflow, with rates that
change along the way. The expected figures are worked out on paper from your rules, never
copied from the app. You check that sheet before I use it.

**Each page** gets the same five checks:

1. Every number matches the sheet.
2. The same fact is the same everywhere: list, detail, dashboard, report, print, export.
3. Every box on it still does something, and no old dinar wording is left.
4. The workflow is clear when used in the real app, in Arabic, on a computer and a phone.
5. The page is needed.

**Findings** go in `docs/audit/findings.md`, one row each: page, what it shows, what it
should show, how serious, your decision, and the fix. `docs/audit/pages.md` ticks off
every page. Each number that gets fixed also gets a test.

## Phases

You approve each phase before the next one starts.

| Phase | What happens | Done when |
|---|---|---|
| **1. Wrong money** | Fix the two problems above. Build the example company. Check every number on every page, print and export. Rerun the checks on copies of the three trials. | Every number matches the sheet, every check passes, and no wrong-money finding is open |
| **2. Drift** | Your three examples. Then walk each workflow in the real app and remove leftover boxes, wording and dinar assumptions. | Every workflow has been walked, and every box does something |
| **3. Fewer pages** | Merge and remove pages from the list you approve. Old links go to the new place. | The menu matches the approved list, and no link is broken |
| **4. Close** | List what stage 6 (dropping the old dinar columns, about the end of January) can safely delete. Update the guides. | Nothing reads those columns except old history you want to keep |

Stage 6 waits for phase 2, because bringing back the bank rate may reuse something it would
delete. The new rate choice is built in phase 2; the example company already uses both rates.

## Pages

There are **115 pages**: 98 in the app, 13 prints, 3 sign-in pages and the setup. Many
are the add, edit and detail screens behind a list, so the menu is what feels crowded: it
has **66 entries**. My suggestions:

- **Remove 12 menu entries without losing a page.** The dashboard menu repeats 4 settings
  links, and 8 others are only filters, such as "Archived" and "Customers".
- **Merge 15 pages into others,** leaving 83 in the app. For example: sales and purchase
  returns, receiving and making payments, and small add/edit forms that can be pop-ups.
- **Remove no feature.** I found no page that nobody can reach.

## Decisions

Decided by the user on 2026-12-29:

1. **Rates:** cash and bank, chosen in the rate box, never tied to an account.
2. **Moving dinars between accounts:** no change. The dinars move with what they are worth in
   dollars, so there is no gain or loss. The app already does this.
3. **Supplier currency:** removed. Suppliers are always in dollars.
4. **Purchases:** in dollars, with the rate and the dinar figure still shown.

Still open: the 15 page merges in the appendix, which can wait until phase 3.

## Not included

- New features, such as the profit and loss statement and the balance sheet.
- Production and staging. Moving them to the main currency stays a separate job.
- Changing real client records. If a trial has a wrong figure, I show you first.
