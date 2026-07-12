"use client";

import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

// External toast manager so notifications can be fired from anywhere in client
// code, without a hook:
//   import { toast } from "@/components/ui/toast";
//   toast.success("Saved");
export const toastManager = Toast.createToastManager();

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
        <Toast.Viewport className="fixed bottom-4 end-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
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
      <Toast.Close
        aria-label="Close"
        className="absolute end-2 top-2 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-4" />
      </Toast.Close>
    </Toast.Root>
  ));
}
