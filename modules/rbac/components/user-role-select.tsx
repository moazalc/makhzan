"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

// Multi-role assignment. `UserRole` was always many-to-many and `getCurrentUser`
// already unions permissions across every role a user holds, so this is a
// UI-only change (spec §4.5) — "warehouse clerk + cashier" is a real
// combination the data model had been paying for and the UI refused to express.
//
// A checkbox list rather than a combobox: it submits with the enclosing form's
// FormData without any client state, matching the native-<select> philosophy
// the rest of the app uses for enums, and role lists are short.
//
// This replaces the inline per-row <select> the users list used to render. With
// several roles per user an inline control would have to be a popover inside a
// table cell; the list now shows read-only chips and assignment happens on the
// user's own page, where there is room to see what each role means.
export function UserRoleSelect({
  roles,
  selected,
  disabled,
}: {
  roles: { id: string; name: string }[];
  selected: string[];
  disabled?: boolean;
}) {
  const t = useDict().users;

  if (roles.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.noRolesDefined}</p>;
  }

  return (
    <div className="space-y-2 rounded-lg border border-input p-3">
      {roles.map((role) => (
        <Label
          key={role.id}
          className="group/field flex items-center gap-2 font-normal"
        >
          <Checkbox
            name="roleIds"
            value={role.id}
            defaultChecked={selected.includes(role.id)}
            disabled={disabled}
          />
          {role.name}
        </Label>
      ))}
      <p className="text-xs text-muted-foreground">{t.rolesHint}</p>
    </div>
  );
}
