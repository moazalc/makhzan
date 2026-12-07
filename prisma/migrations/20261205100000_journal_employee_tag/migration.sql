-- An employee is not a ThirdParty, so salary and advance lines need their own tag.
ALTER TABLE "JournalLine" ADD COLUMN "employeeId" TEXT;
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
