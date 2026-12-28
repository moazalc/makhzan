import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { Page, PageHeader } from "@/components/layout/page";
import { ManualEntryForm } from "@/components/books/manual-entry-form";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { postableAccounts } from "@/modules/books/accounts";
import { entryRates } from "@/modules/books/manual";

export default async function NewManualEntryPage() {
  await guardPage("books:read", "journal:manual");
  const t = (await getDictionary(await getLocale())).books;
  const today = new Date();
  // A currency with no rate on file leaves its box empty for the user.
  const [accounts, rates] = await Promise.all([postableAccounts(), entryRates(today)]);

  return (
    <Page>
      <PageHeader title={t.manual.title} subtitle={t.manual.subtitle} breadcrumbs={[{ label: t.manual.new }]} />
      <JournalModeNote text={t.modeOff} />
      <ManualEntryForm accounts={accounts} rates={rates} />
    </Page>
  );
}
