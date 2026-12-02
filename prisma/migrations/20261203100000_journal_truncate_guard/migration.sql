-- TRUNCATE skips row triggers, so it would empty a posted journal. Refuse it,
-- except inside the test reset's purge (the same switch the DELETE guard reads).
CREATE FUNCTION journal_no_truncate() RETURNS trigger AS $$
BEGIN
  IF current_setting('makhzan.ledger_purge', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'JOURNAL_IMMUTABLE';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entry_no_truncate
  BEFORE TRUNCATE ON "JournalEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION journal_no_truncate();
CREATE TRIGGER journal_line_no_truncate
  BEFORE TRUNCATE ON "JournalLine"
  FOR EACH STATEMENT EXECUTE FUNCTION journal_no_truncate();
