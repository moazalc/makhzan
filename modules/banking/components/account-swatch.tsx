import { cn } from "@/lib/utils";
import { accountColorSpec } from "../colors";

// The account colour, rendered as a real swatch. Always sits NEXT TO the account
// name — colour is the accelerator that makes a long list scannable, never the
// identifier itself. Renders nothing when the account has no colour.
export function AccountSwatch({
  color,
  locale = "ar",
  className,
}: {
  color: string | null | undefined;
  locale?: "en" | "ar";
  className?: string;
}) {
  const spec = accountColorSpec(color);
  if (!spec) return null;
  const label = spec.label[locale];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/25",
        spec.dot,
        className,
      )}
    />
  );
}
