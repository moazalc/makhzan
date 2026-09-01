"use client";

import { useActionState } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { ProfileFormState } from "../profile-actions";
import type { MyPreferences } from "../profile-service";

type Action = (
  state: ProfileFormState,
  formData: FormData,
) => Promise<ProfileFormState>;

export type PickerOption = { id: string; label: string };

export function ProfilePreferencesForm({
  action,
  initial,
  warehouses,
  accounts,
}: {
  action: Action;
  initial: MyPreferences;
  /** Null when the user can't read warehouses — the field is simply absent. */
  warehouses: PickerOption[] | null;
  accounts: PickerOption[] | null;
}) {
  const dict = useDict();
  const t = dict.profile.preferences;
  const [state, formAction, pending] = useActionState<
    ProfileFormState,
    FormData
  >(action, {});

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <form action={formAction} className="space-y-4">
      {state.ok && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm text-success">
          {t.saved}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="locale" label={t.fields.locale} error={err("locale")}>
          <Select id="locale" name="locale" defaultValue={initial.locale ?? ""}>
            {/* "" is a real choice: follow whatever the organization sets. */}
            <option value="">{t.inherit}</option>
            <option value="ar">{t.locales.ar}</option>
            <option value="en">{t.locales.en}</option>
          </Select>
        </Field>

        <Field id="theme" label={t.fields.theme} error={err("theme")}>
          <Select id="theme" name="theme" defaultValue={initial.theme ?? ""}>
            <option value="">{t.inherit}</option>
            <option value="light">{t.themes.light}</option>
            <option value="dark">{t.themes.dark}</option>
          </Select>
        </Field>

        <Field
          id="calendar"
          label={t.fields.calendar}
          hint={t.hints.calendar}
          error={err("calendar")}
        >
          <Select id="calendar" name="calendar" defaultValue={initial.calendar ?? ""}>
            <option value="">{t.inherit}</option>
            <option value="gregorian">{t.calendars.gregorian}</option>
            <option value="hijri">{t.calendars.hijri}</option>
            <option value="dual">{t.calendars.dual}</option>
          </Select>
        </Field>

        <Field
          id="pageSize"
          label={t.fields.pageSize}
          hint={t.hints.pageSize}
          error={err("pageSize")}
        >
          <Input
            id="pageSize"
            name="pageSize"
            inputMode="numeric"
            placeholder={t.inherit}
            defaultValue={initial.pageSize != null ? String(initial.pageSize) : ""}
          />
        </Field>

        {warehouses && (
          <Field
            id="defaultWarehouseId"
            label={t.fields.defaultWarehouse}
            hint={t.hints.operationalDefaults}
          >
            <Select
              id="defaultWarehouseId"
              name="defaultWarehouseId"
              defaultValue={initial.defaultWarehouseId ?? ""}
            >
              <option value="">{t.none}</option>
              {warehouses.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        )}

        {accounts && (
          <Field id="defaultBankAccountId" label={t.fields.defaultAccount}>
            <Select
              id="defaultBankAccountId"
              name="defaultBankAccountId"
              defaultValue={initial.defaultBankAccountId ?? ""}
            >
              <option value="">{t.none}</option>
              {accounts.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>

      <Button type="submit" disabled={pending}>
        {dict.common.save}
      </Button>
    </form>
  );
}
