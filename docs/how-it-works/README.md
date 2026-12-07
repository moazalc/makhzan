# How it works

Plain explanations of how Makhzan behaves, one flow per chapter. Written for
the people running the business and for whoever works on the code next.

Each chapter says what the app does today. When a rule changes, the chapter
changes in the same commit.

1. [Money and rates](money.md): currencies, exchange rates, what gets frozen
   when, and where profit comes from.
2. [The books](books.md): the journal, the chart of accounts, and the rules the
   database enforces.

Coming with the books work (`docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`):
USD measurement, the journal, closing a month, and the exchange-rate tools.
Each chapter lands with the phase that builds it, and `money.md` is rewritten
when profit moves to USD.
