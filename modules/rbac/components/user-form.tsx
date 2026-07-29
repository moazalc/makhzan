"use client";

import { useActionState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { UserRoleSelect } from "./user-role-select";
import type { UserFormState } from "../users-actions";

type Action = (
  state: UserFormState,
  formData: FormData,
) => Promise<UserFormState>;

export type UserInitial = {
  id: string;
  name: string;
  email: string;
  roleIds: string[];
  disabled: boolean;
  isSuperAdmin: boolean;
};

export function UserForm({
  action,
  roles,
  initial,
}: {
  action: Action;
  roles: { id: string; name: string }[];
  initial?: UserInitial;
}) {
  const dict = useDict();
  const t = dict.users;
  const [state, formAction, pending] = useActionState<UserFormState, FormData>(
    action,
    {},
  );
  const isEdit = !!initial;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <form action={formAction} className="max-w-lg space-y-6">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      <Field id="name" label={t.fields.name} error={err("name")}>
        <Input id="name" name="name" defaultValue={initial?.name ?? ""} required />
      </Field>

      <Field id="email" label={t.fields.email} error={err("email")}>
        <Input
          id="email"
          name="email"
          type="email"
          defaultValue={initial?.email ?? ""}
          required
        />
      </Field>

      {!isEdit && (
        <Field id="password" label={t.fields.password} error={err("password")}>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
          />
        </Field>
      )}

      <Field id="roleIds" label={t.fields.roles}>
        <UserRoleSelect roles={roles} selected={initial?.roleIds ?? []} />
      </Field>

      {isEdit && (
        <Field
          id="newPassword"
          label={t.fields.newPassword}
          error={err("newPassword")}
        >
          <Input
            id="newPassword"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            placeholder={t.fields.newPasswordHint}
          />
        </Field>
      )}

      {isEdit && (
        <Label className="flex items-center gap-2 font-normal">
          <Checkbox
            name="disabled"
            value="on"
            defaultChecked={initial?.disabled ?? false}
          />
          {t.fields.disabled}
        </Label>
      )}

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {dict.common.save}
        </Button>
        <Link
          href="/settings/users"
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}

