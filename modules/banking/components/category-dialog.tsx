"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createExpenseCategoryAction, type DialogFormState } from "../actions";

// Lives on the categories page, but is also opened as a shortcut from screens
// that pick a category (landed costs), so those don't have to leave a half-filled
// form to go create one. `onCreated` hands the new row straight back to them.
export function CategoryDialog({
  variant,
  onCreated,
}: {
  variant?: "default" | "outline";
  onCreated?: (category: { id: string; name: string; nameEn: string | null }) => void;
} = {}) {
  const dict = useDict();
  const t = dict.banking.expense.categories;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    createExpenseCategoryAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
      if (state.created) onCreated?.(state.created);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, state.created, t.success, onCreated]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant={variant} />}>
        <Plus />
        {t.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cat-name">{t.name}</Label>
              <Input id="cat-name" name="name" dir="rtl" autoComplete="off" />
              {err("name") && <p className="text-sm text-destructive">{err("name")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-nameEn">{t.nameEn}</Label>
              <Input id="cat-nameEn" name="nameEn" dir="ltr" autoComplete="off" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cat-note">{t.note}</Label>
            <Textarea id="cat-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
