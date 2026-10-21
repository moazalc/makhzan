import Link from "next/link";
import { cn } from "@/lib/utils";

/** Two or three choices side by side, each a link to the report with it chosen. */
export function Segment({ items }: { items: { label: string; href: string; active: boolean }[] }) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border bg-card">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          // aria-current, not just a colour: the active choice is information,
          // and a screen reader gets nothing from a background shade.
          aria-current={item.active ? "true" : undefined}
          className={cn(
            "px-3 py-1 text-sm transition-colors",
            item.active ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}
