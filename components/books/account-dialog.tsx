"use client";

import { useActionState, useRef, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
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
import { Select } from "@/components/ui/select";
import { USER_CODE_RANGES } from "@/lib/ledger/chart";
import {
  createAccountAction,
  renameAccountAction,
  suggestCodeAction,
  type BooksFormState,
} from "@/modules/books/actions";

type AccountType = keyof typeof USER_CODE_RANGES;
const TYPES = Object.keys(USER_CODE_RANGES) as AccountType[];

/**
 * Create (type, code, names) or rename (names only) a user-made ledger account.
 * Type and code are fixed at creation (plan Decision 6), so rename mode never
 * shows them.
 */
export function AccountDialog(
  props: { mode: "create" } | { mode: "rename"; account: { id: string; name: string; nameEn: string | null } },
) {
  const dict = useDict();
  const t = dict.books.account;
  const rename = props.mode === "rename" ? props.account : null;

  const [open, setOpen] = useState(false);
  const [type, setType] = useState<AccountType>("EXPENSE");
  const [code, setCode] = useState("");
  const base = rename ? renameAccountAction.bind(null, rename.id) : createAccountAction;
  // Close and toast in the action itself, after its result: every success
  // does, including a second one in the same mounted page, and no effect is needed.
  const [state, formAction, pending] = useActionState<BooksFormState, FormData>(async (prev, formData) => {
    const result = await base(prev, formData);
    if (result.ok) {
      setOpen(false);
      toast.success(t.success);
    }
    return result;
  }, {});

  // Suggest the next free code when the dialog opens or the type changes; the
  // latest request wins.
  const request = useRef(0);
  const suggest = (forType: AccountType) => {
    const mine = ++request.current;
    void suggestCodeAction(forType).then((c) => {
      if (mine === request.current) setCode(c);
    });
  };

  const err = (field: string) => {
    const key = state.errors?.[field]?.[0];
    return key ? ((dict.books.errors as Record<string, string>)[key] ?? key) : undefined;
  };
  const [lo, hi] = USER_CODE_RANGES[type];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && !rename) suggest(type);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant={rename ? "outline" : "default"} />}>
        {rename ? <Pencil /> : <Plus />}
        {rename ? t.rename : t.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{rename ? t.renameTitle : t.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}

          {!rename && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="acc-type">{t.type}</Label>
                <Select id="acc-type" name="type" value={type} onChange={(e) => {
                    const next = e.target.value as AccountType;
                    setType(next);
                    suggest(next);
                  }}>
                  {TYPES.map((x) => (
                    <option key={x} value={x}>
                      {dict.books.accountType[x]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="acc-code">{t.code}</Label>
                <Input
                  id="acc-code"
                  name="code"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t.codeHint.replace("{from}", String(lo)).replace("{to}", String(hi))}
                </p>
                {err("code") && <p className="text-sm text-destructive">{err("code")}</p>}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="acc-name">{t.name}</Label>
              <Input id="acc-name" name="name" dir="rtl" autoComplete="off" defaultValue={rename?.name ?? ""} />
              {err("name") && <p className="text-sm text-destructive">{err("name")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="acc-nameEn">{t.nameEn}</Label>
              <Input id="acc-nameEn" name="nameEn" dir="ltr" autoComplete="off" defaultValue={rename?.nameEn ?? ""} />
            </div>
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>{dict.common.cancel}</DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
