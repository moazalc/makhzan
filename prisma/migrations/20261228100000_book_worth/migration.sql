-- What an account's money cost in the main currency (book worth), and what each
-- movement took out or put in, with the exchange gain or loss it made.
--
-- Nullable on purpose. A movement from before this has no book worth and is
-- never given one. An account's own figure is NULL until its first movement
-- after this, which starts it from the balance at that day's rate.
ALTER TABLE "BankAccount" ADD COLUMN "bookWorthMain" DECIMAL(16,2);
ALTER TABLE "AccountTransaction" ADD COLUMN "bookWorthDeltaMain" DECIMAL(16,2);
ALTER TABLE "AccountTransaction" ADD COLUMN "fxGainLossMain" DECIMAL(16,2);
