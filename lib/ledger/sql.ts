// SQL fragments shared by everything that reads the journal back (the nightly
// check, the books screens). Each expects JournalLine aliased as `l`.

/** A line's held amount in its own currency, signed: + on the debit side. */
export const HELD_SQL = `(CASE WHEN l."debitMain" > 0 THEN l."amount" ELSE -l."amount" END)`;
