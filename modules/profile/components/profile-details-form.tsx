"use client";

import { useActionState, useEffect, useRef } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { updateNameAction, type ProfileFormState } from "../profile-actions";

export function ProfileDetailsForm({
  name,
  email,
}: {
  name: string;
  email: string;
}) {
  const dict = useDict();
  const t = dict.profile;
  const [state, formAction, pending] = useActionState<
    ProfileFormState,
    FormData
  >(updateNameAction, {});
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      toast.success(t.saved);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.saved]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <form action={formAction} className="space-y-6">
      <Field id="name" label={t.fields.name} error={err("name")}>
        <Input id="name" name="name" defaultValue={name} required />
      </Field>

      <Field id="email" label={t.fields.email} hint={t.emailHint}>
        <Input id="email" value={email} disabled readOnly />
      </Field>

      <Button type="submit" disabled={pending}>
        {pending ? t.saving : t.save}
      </Button>
    </form>
  );
}
