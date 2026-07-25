import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getEmployeeById, getUnlinkedUserOptions } from "@/modules/banking/queries";
import { updateEmployeeAction } from "@/modules/banking/actions";
import { serializeEmployeeForForm } from "@/modules/banking/serialize";
import { EmployeeForm } from "@/modules/banking/components/employee-form";
import { guardPage } from "@/lib/rbac/guard";

export default async function EditEmployeePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("salaries:manage");
  const { id } = await params;
  const record = await getEmployeeById(id);
  if (!record) notFound();

  const users = await getUnlinkedUserOptions(record.userId);
  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.employee;
  const update = updateEmployeeAction.bind(null, id);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t.editTitle}</h1>
      <EmployeeForm action={update} initial={serializeEmployeeForForm(record)} users={users} />
    </div>
  );
}
