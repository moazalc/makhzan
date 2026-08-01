import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { createEmployeeAction } from "@/modules/banking/actions";
import { peekNextEmployeeRef } from "@/modules/banking/service";
import { getUnlinkedUserOptions } from "@/modules/banking/queries";
import { EmployeeForm } from "@/modules/banking/components/employee-form";
import { Page, PageHeader } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewEmployeePage() {
  await guardPage("salaries:manage");
  const [nextRef, users] = await Promise.all([peekNextEmployeeRef(), getUnlinkedUserOptions()]);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.employee;

  return (
    <Page width="narrow">
      <PageHeader title={t.newTitle} />
      <EmployeeForm action={createEmployeeAction} nextRef={nextRef} users={users} />
    </Page>
  );
}
