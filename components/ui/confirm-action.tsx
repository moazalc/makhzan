"use client";

import { cloneElement, type ReactElement } from "react";
import { AlertTriangle, OctagonAlert } from "lucide-react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogClose,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The confirmation seam.
//
// Before this, "are you sure?" was written three different ways: a raw
// `window.confirm` in an onSubmit handler (seven call sites), a hand-rolled
// AlertDialog (one), and nothing at all where it was simply forgotten. The
// browser dialog is the bad one — it can't be translated, ignores RTL, can't
// carry a secondary action, and looks nothing like the rest of the app.
//
// So: one component, wrapping whatever the trigger already was. It renders the
// AlertDialog itself, which means a call site never assembles dialog parts by
// hand and every confirmation in the app is automatically the same shape.
//
// It commits to `tone` rather than to specific copy, so this stays a UI
// primitive: "destructive" for things that undo work, "warning" for things that
// merely close a door behind you (receiving goods freezes landed costs), and
// "default" for a plain double-check.
// ---------------------------------------------------------------------------

type Tone = "default" | "warning" | "destructive";

/**
 * How the confirm button actually fires. Exactly one is required — the three
 * cover every shape a confirmable action takes in this codebase:
 *
 *  • `action`  — a server action. The wrapper puts the <form> in the footer, so
 *                the trigger no longer needs one around it at all.
 *  • `formId`  — an EXISTING form elsewhere on the page, submitted by `id` via
 *                the HTML `form` attribute. This is what lets a dialog rendered
 *                in a portal submit the builder form it visually belongs to.
 *  • `onConfirm` — a plain client callback.
 */
type Fire =
  | { action: (formData: FormData) => void; formId?: never; onConfirm?: never }
  | { formId: string; action?: never; onConfirm?: never }
  | { onConfirm: () => void; action?: never; formId?: never };

export type ConfirmActionProps = Fire & {
  /** The trigger. A single element — usually the Button that used to be there. */
  children: ReactElement<{ type?: "button" | "submit" | "reset" }>;
  title: string;
  /** The explanation. This is the part users actually read; don't skip it. */
  body?: string;
  tone?: Tone;
  confirmLabel: string;
  cancelLabel?: string;
  /**
   * An optional way OUT of the dialog that isn't "cancel" — the route the user
   * probably wanted. Receiving goods without landed costs offers "record them
   * first" here, which is the whole reason the warning exists.
   */
  secondary?: { label: string; href: string };
  /**
   * When false the dialog is skipped entirely and the trigger renders bare.
   * Confirmations are usually conditional (warn only when landed costs are
   * missing), and gating here keeps that `if` out of every call site.
   */
  enabled?: boolean;
};

const toneIcon: Record<Tone, typeof AlertTriangle | null> = {
  default: null,
  warning: AlertTriangle,
  destructive: OctagonAlert,
};

const toneIconClass: Record<Tone, string> = {
  default: "",
  warning: "text-warning",
  destructive: "text-destructive",
};

export function ConfirmAction({
  children,
  title,
  body,
  tone = "default",
  confirmLabel,
  cancelLabel,
  secondary,
  enabled = true,
  action,
  formId,
  onConfirm,
}: ConfirmActionProps) {
  const dict = useDict();

  // Nothing to confirm — hand back the trigger untouched. It keeps whatever it
  // already did (a submit button stays a submit button in its own form).
  if (!enabled) return children;

  const Icon = toneIcon[tone];
  const confirmVariant = tone === "destructive" ? "destructive" : "default";

  // `formId` and `onConfirm` both reach OUTSIDE the dialog, so the dialog has to
  // close itself — hence AlertDialogClose. The `action` case deliberately does
  // not: its <form> lives inside the popup, and unmounting it mid-submit would
  // race the server action.
  const confirm = onConfirm ? (
    <AlertDialogClose
      render={<Button type="button" variant={confirmVariant} onClick={onConfirm} />}
    >
      {confirmLabel}
    </AlertDialogClose>
  ) : formId ? (
    <AlertDialogClose render={<Button type="submit" variant={confirmVariant} form={formId} />}>
      {confirmLabel}
    </AlertDialogClose>
  ) : (
    <Button type="submit" variant={confirmVariant}>
      {confirmLabel}
    </Button>
  );

  const footer = (
    <AlertDialogFooter>
      <AlertDialogClose render={<Button type="button" variant="outline" />}>
        {cancelLabel ?? dict.common.cancel}
      </AlertDialogClose>
      {secondary && (
        <Link href={secondary.href} className={cn(buttonVariants({ variant: "outline" }))}>
          {secondary.label}
        </Link>
      )}
      {confirm}
    </AlertDialogFooter>
  );

  return (
    <AlertDialog>
      {/* Forced to type="button": with `formId` the trigger sits INSIDE the very
          form the dialog guards, and a submit trigger would fire the action on
          the way to asking whether to fire it. When `enabled` is false the child
          is returned untouched above, so it keeps its own type. */}
      <AlertDialogTrigger render={cloneElement(children, { type: "button" })} />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            {Icon && <Icon className={cn("size-5 shrink-0", toneIconClass[tone])} />}
            {title}
          </AlertDialogTitle>
          {body && <AlertDialogDescription>{body}</AlertDialogDescription>}
        </AlertDialogHeader>
        {/* A server action gets its own <form> here; `formId` and `onConfirm`
            reach outward instead, so the footer stands alone. */}
        {action ? <form action={action}>{footer}</form> : footer}
      </AlertDialogContent>
    </AlertDialog>
  );
}
