"use client";

import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The button of a one-click form (confirm, restore, delete…). While its action
 * runs it is off and turning, so a slow one is not pressed again.
 */
export function SubmitButton({ children, disabled, ...props }: React.ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button {...props} type="submit" disabled={disabled || pending} aria-busy={pending}>
      {pending && <Loader2 className="animate-spin" />}
      {children}
    </Button>
  );
}
