import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

// The one form-row primitive: a label above its control, with an optional hint
// and a validation error below. The hint yields to the error so the row never
// shows both at once. Every module form composed its own copy of this — this is
// that shape, extracted (architecture: one shared abstraction, not eleven).
export function Field({
  id,
  label,
  error,
  hint,
  className,
  children,
}: {
  id?: string;
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {/* A hint you can't read is a hint that isn't there. */}
      {hint && !error && <p className="text-sm text-muted-foreground">{hint}</p>}
      {error && <p className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}
