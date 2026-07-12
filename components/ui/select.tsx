import * as React from "react"

import { cn } from "@/lib/utils"

// A styled native `<select>`. Native (not the Base UI popover Select) on
// purpose: it submits with the enclosing `<form>`'s FormData without any client
// state, which is exactly what our server-action forms need for enum dropdowns.
// Keeps the native disclosure arrow (logical-property padding for RTL).
function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 [&>option]:bg-background [&>option]:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  )
}

export { Select }
