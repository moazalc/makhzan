import { Badge } from "./badge";
import { cn } from "@/lib/utils";

// The single way any status renders in the app. Domain code decides the *tone*
// (what a status means in its context — e.g. VALIDATED is "danger/unpaid" on an
// invoice but "success/received" on a goods receipt); this decides the *look*.
// One place owns each tone's colour, so "Paid" can never be four colours again.
export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

const TONE_VARIANT = {
  neutral: "secondary",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const;

export function StatusBadge({
  tone,
  label,
  strike,
  className,
}: {
  tone: StatusTone;
  label: string;
  /** Cancelled/void states read as struck-through neutral. */
  strike?: boolean;
  className?: string;
}) {
  return (
    <Badge
      variant={TONE_VARIANT[tone]}
      className={cn(strike && "line-through", className)}
    >
      {label}
    </Badge>
  );
}
