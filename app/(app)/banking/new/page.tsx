import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { createAccountAction } from "@/modules/banking/actions";
import { peekNextAccountRef } from "@/modules/banking/service";
import { AccountForm } from "@/modules/banking/components/account-form";

export default async function NewAccountPage() {
  const nextRef = await peekNextAccountRef();
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t.newTitle}</h1>
      <AccountForm action={createAccountAction} nextRef={nextRef} />
    </div>
  );
}
