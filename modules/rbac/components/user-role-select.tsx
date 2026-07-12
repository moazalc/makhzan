"use client";

import { useTransition } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { assignRoleAction } from "../users-actions";

export function UserRoleSelect({
  userId,
  roleId,
  roles,
  disabled,
}: {
  userId: string;
  roleId: string | null;
  roles: { id: string; name: string }[];
  disabled: boolean;
}) {
  const t = useDict().users;
  const [pending, startTransition] = useTransition();

  return (
    <select
      value={roleId ?? ""}
      disabled={disabled || pending}
      onChange={(e) => {
        const value = e.target.value;
        startTransition(async () => {
          await assignRoleAction(userId, value);
          toast.success(t.roleUpdated);
        });
      }}
      className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <option value="">{t.noRole}</option>
      {roles.map((role) => (
        <option key={role.id} value={role.id}>
          {role.name}
        </option>
      ))}
    </select>
  );
}
