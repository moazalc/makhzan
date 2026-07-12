"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { PERMISSIONS, type PermissionKey } from "@/lib/rbac/permissions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { RoleFormState } from "../actions";

type Action = (
  state: RoleFormState,
  formData: FormData,
) => Promise<RoleFormState>;

export type RoleInitial = {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissionKeys: string[];
};

// Permission matrix layout, derived once from the code catalog: module → its
// keys. Adding a permission in permissions.ts makes a checkbox appear here.
const GROUPS: [string, PermissionKey[]][] = buildGroups();

function buildGroups(): [string, PermissionKey[]][] {
  const map = new Map<string, PermissionKey[]>();
  for (const key of Object.keys(PERMISSIONS) as PermissionKey[]) {
    const mod = key.split(":")[0];
    const arr = map.get(mod) ?? [];
    arr.push(key);
    map.set(mod, arr);
  }
  return [...map.entries()];
}

export function RoleForm({
  action,
  initial,
  canManage,
}: {
  action: Action;
  initial?: RoleInitial;
  canManage: boolean;
}) {
  const dict = useDict();
  const t = dict.roles;
  const [state, formAction, pending] = useActionState<RoleFormState, FormData>(
    action,
    {},
  );
  // System roles are owned by the seed; a read-only viewer can't edit either.
  const readOnly = !!initial?.isSystem || !canManage;
  const [checked, setChecked] = useState<Set<string>>(
    new Set(initial?.permissionKeys ?? []),
  );

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  function setKeys(keys: string[], on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  const moduleLabel = (m: string) =>
    (t.permissionModules as Record<string, string>)[m] ?? m;
  const actionLabel = (key: string) => {
    const act = key.split(":")[1];
    return (t.permissionActions as Record<string, string>)[act] ?? act;
  };

  return (
    <form action={formAction} className="max-w-2xl space-y-8">
      {formError && (
        <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}
      {initial?.isSystem && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">
          {t.readOnlyNote}
        </p>
      )}

      <Field id="name" label={t.fields.name} error={err("name")}>
        <Input
          id="name"
          name="name"
          defaultValue={initial?.name ?? ""}
          disabled={readOnly}
          required
        />
      </Field>

      <Field id="description" label={t.fields.description}>
        <Textarea
          id="description"
          name="description"
          defaultValue={initial?.description ?? ""}
          disabled={readOnly}
        />
      </Field>

      <section className="space-y-4">
        <Label>{t.fields.permissions}</Label>
        <div className="space-y-4">
          {GROUPS.map(([mod, keys]) => {
            const allOn = keys.every((k) => checked.has(k));
            const noneOn = keys.every((k) => !checked.has(k));
            return (
              <div key={mod} className="space-y-3 rounded-lg border p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">{moduleLabel(mod)}</h3>
                  {!readOnly && (
                    <div className="flex gap-3 text-xs text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => setKeys(keys, true)}
                        disabled={allOn}
                        className="hover:text-foreground disabled:opacity-40"
                      >
                        {t.selectAll}
                      </button>
                      <button
                        type="button"
                        onClick={() => setKeys(keys, false)}
                        disabled={noneOn}
                        className="hover:text-foreground disabled:opacity-40"
                      >
                        {t.selectNone}
                      </button>
                    </div>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {keys.map((key) => (
                    <Label
                      key={key}
                      className="flex items-center gap-2 font-normal"
                    >
                      <Checkbox
                        name="permission"
                        value={key}
                        checked={checked.has(key)}
                        onCheckedChange={(value) => setKeys([key], value === true)}
                        disabled={readOnly}
                      />
                      {actionLabel(key)}
                    </Label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex gap-3">
        {!readOnly && (
          <Button type="submit" disabled={pending}>
            {dict.common.save}
          </Button>
        )}
        <Link
          href="/settings/roles"
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {readOnly ? t.actions.back : dict.common.cancel}
        </Link>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id?: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
