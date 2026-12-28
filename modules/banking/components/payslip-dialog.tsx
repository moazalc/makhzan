"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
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
import { DealRateField } from "@/components/ui/deal-rate-field";
import { Select } from "@/components/ui/select";
import { createPayslipAction, type DialogFormState } from "../actions";

export type EmployeeOption = { id: string; ref: string; name: string; currency: string };

// When `employeeId` is fixed (from an employee page) the picker is hidden.
export function PayslipDialog({
  employees,
  employeeId,
}: {
  employees: EmployeeOption[];
  employeeId?: string;
}) {
  const dict = useDict();
  const t = dict.banking.payslip;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    createPayslipAction,
    {},
  );
  const [employee, setEmployee] = useState(employeeId ?? "");
  const [gross, setGross] = useState("");
  const currency = employees.find((e) => e.id === employee)?.currency ?? "";
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <Plus />
        {t.new}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.newTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          {employeeId ? (
            <input type="hidden" name="employeeId" value={employeeId} />
          ) : (
            <div className="space-y-2">
              <Label htmlFor="ps-employee">{t.employee}</Label>
              <Select id="ps-employee" name="employeeId" value={employee} onChange={(e) => setEmployee(e.target.value)}>
                <option value="" disabled>
                  —
                </option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.currency})
                  </option>
                ))}
              </Select>
              {err("employeeId") && <p className="text-sm text-destructive">{err("employeeId")}</p>}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ps-period">{t.period}</Label>
              <Input id="ps-period" name="period" type="month" />
              <p className="text-xs text-muted-foreground">{t.periodHint}</p>
              {err("period") && <p className="text-sm text-destructive">{err("period")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ps-gross">{t.gross}</Label>
              <Input
                id="ps-gross"
                name="grossSalary"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
                placeholder="—"
                value={gross}
                onChange={(e) => setGross(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t.grossHint}</p>
            </div>
          </div>

          <DealRateField
            id="ps-rate"
            currency={currency}
            accountCurrency={currency}
            amount={gross}
            error={err("rate")}
          />

          <div className="space-y-2">
            <Label htmlFor="ps-note">{t.note}</Label>
            <Input id="ps-note" name="note" autoComplete="off" />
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
