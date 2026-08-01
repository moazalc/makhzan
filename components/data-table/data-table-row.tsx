"use client";

import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

// Makes a whole table row open its record — the row IS the link, so nobody has
// to hunt for which column happens to be clickable this time (it was the ref on
// one page and the name on the next).
//
// A real <a> can't wrap <tr>, and the overlay-anchor trick breaks table layout,
// so this navigates on click. The cost of that is the things an anchor gives you
// for free, which is why each is handled below: modifier-click opens a tab,
// Enter works from the keyboard, and the row is reachable via tab order.
//
// Cells keep their own links and buttons — the row bails out whenever the click
// started inside something else interactive, so row-actions menus, inline links
// and checkboxes behave exactly as they did.
const INTERACTIVE = "a, button, input, select, textarea, label, [role='menuitem'], [role='dialog']";

export function DataTableRow({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();

  const fromInteractive = (target: EventTarget | null) =>
    target instanceof Element && target.closest(INTERACTIVE) !== null;

  return (
    <tr
      role="link"
      tabIndex={0}
      className={cn("cursor-pointer", className)}
      onClick={(e) => {
        if (fromInteractive(e.target)) return;
        // Dragging out a selection ends in a click; don't navigate away from
        // text someone just highlighted to copy.
        if (window.getSelection()?.toString()) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) {
          window.open(href, "_blank", "noopener");
          return;
        }
        router.push(href);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || fromInteractive(e.target)) return;
        e.preventDefault();
        router.push(href);
      }}
    >
      {children}
    </tr>
  );
}
