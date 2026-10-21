"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

// A styled native `<select>`. Native (not the Base UI popover Select) on
// purpose: it submits with the enclosing `<form>`'s FormData without any client
// state, which is exactly what our server-action forms need for enum dropdowns.
// Keeps the native disclosure arrow (logical-property padding for RTL).
//
// Controlled use (`value`) has one trap this component closes: React 19 calls
// `form.reset()` after every `<form action={fn}>` submit — failed ones included
// — and a reset puts a select back on its `defaultSelected` option. React never
// sets that for a controlled `value`, so the select silently fell back to its
// FIRST option while state still held the user's choice; nothing re-rendered,
// and the retry submitted the wrong value (a transfer out of the wrong account).
// Mirroring `value` onto `defaultSelected` makes the reset land where the user is.
function Select({ className, children, ref, ...props }: React.ComponentProps<"select">) {
  const innerRef = React.useRef<HTMLSelectElement>(null)
  const { value } = props

  React.useImperativeHandle(ref, () => innerRef.current!, [])

  // Every commit, not on `[value]`: options can change under the same value.
  React.useLayoutEffect(() => {
    const el = innerRef.current
    if (!el || value === undefined) return
    const selected = new Set((Array.isArray(value) ? value : [value]).map(String))
    // The `selected` attribute IS `defaultSelected` (it reflects); written as
    // the attribute because happy-dom, which the tests run in, lacks the property.
    for (const option of el.options) {
      option.toggleAttribute("selected", selected.has(option.value))
    }
  })

  return (
    <select
      ref={innerRef}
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
