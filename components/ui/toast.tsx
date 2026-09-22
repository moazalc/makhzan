"use client";

import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

// External toast manager so notifications can be fired from anywhere in client
// code, without a hook:
//   import { toast } from "@/components/ui/toast";
//   toast.success("Saved");
export const toastManager = Toast.createToastManager<ToastData>();

/** Extra per-toast options — see ToastList. */
export type ToastData = { closeLabel?: string };

export const toast = {
  success: (title: string, description?: string) =>
    toastManager.add({ title, description, type: "success" }),
  error: (title: string, description?: string) =>
    toastManager.add({ title, description, type: "error" }),
  message: (title: string, description?: string) =>
    toastManager.add({ title, description }),
};

// Wraps the app: provides the manager context and renders the toast viewport.
export function Toaster({ children }: { children: React.ReactNode }) {
  return (
    <Toast.Provider toastManager={toastManager}>
      {children}
      <Toast.Portal>
        {/* Top centre: where the eye already is, and clear of the phone tab bar.
            `left-1/2` + translate is direction-neutral, so it centres in RTL too. */}
        <Toast.Viewport className="fixed top-4 left-1/2 z-50 flex w-96 max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2 outline-none">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager<ToastData>();
  return toasts.map((item) => (
    <Toast.Root
      key={item.id}
      toast={item}
      className={cn(
        "relative rounded-lg border bg-popover p-4 pe-9 text-popover-foreground shadow-lg",
        "transition-all data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
        item.type === "success" && "border-s-4 border-s-emerald-500",
        item.type === "error" && "border-s-4 border-s-destructive",
      )}
    >
      <Toast.Title className="text-sm font-medium" />
      <Toast.Description className="text-sm text-muted-foreground" />
      {/* Buttons, for a toast that asks for a choice rather than reporting one
          (What's new). `actionProps` renders the main one; `data.closeLabel` a
          plain-words close beside it, for people who would not read an ✕. */}
      {(item.actionProps || item.data?.closeLabel) && (
        <div className="mt-3 flex gap-2">
          {item.actionProps && (
            <Toast.Action className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90" />
          )}
          {item.data?.closeLabel && (
            <Toast.Close className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
              {item.data.closeLabel}
            </Toast.Close>
          )}
        </div>
      )}
      <Toast.Close
        aria-label="Close"
        className="absolute end-2 top-2 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-4" />
      </Toast.Close>
    </Toast.Root>
  ));
}
