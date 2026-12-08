import type { Currency } from "@/lib/generated/prisma/client";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { Page, PageHeader } from "@/components/layout/page";
import { ManualEntryForm } from "@/components/books/manual-entry-form";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { postableAccounts } from "@/modules/books/accounts";
import { perUsdRate } from "@/modules/books/manual";

export default async function NewManualEntryPage() {
  await guardPage("books:read", "journal:manual");
  const t = (await getDictionary(await getLocale())).books;
  const today = new Date();
  const foreign: Exclude<Currency, "USD">[] = ["LYD", "AED"];
  const [accounts, perUsd] = await Promise.all([postableAccounts(), Promise.all(foreign.map((c) => perUsdRate(c, today)))]);
  // A currency with no rate on file leaves its box empty for the user.
  const rates = Object.fromEntries(foreign.map((c, i) => [c, perUsd[i]?.toString() ?? ""]));

  return (
    <Page>
      <PageHeader title={t.manual.title} subtitle={t.manual.subtitle} breadcrumbs={[{ label: t.manual.new }]} />
      <JournalModeNote text={t.modeOff} />
      <ManualEntryForm accounts={accounts} rates={rates} />
    </Page>
  );
}
