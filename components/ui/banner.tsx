import {
  AlertTriangle,
  CheckCircle2,
  Info,
  OctagonAlert,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The one standing-message banner.
//
// These messages were being written as bare <p className="text-xs
// text-muted-foreground"> — small grey sentences that read as page furniture
// and get skipped, which is the opposite of what they are for. "Landed costs
// can no longer be added" and "nothing changes until you apply" are the two
// facts a reader most needs off those screens, and both were the least visible
// thing on them.
//
// An icon and a colour do the work a paragraph of grey text cannot: they say
// what KIND of message this is before it has been read. The border is what
// separates it from the page — the same treatment ErrorBanner already gives a
// failure, generalized to the other three things a message can be.
//
// ErrorBanner stays as it is: it is the inline FORM-error slot (it renders
// nothing when empty, and callers rely on that). This is for messages the page
// states unconditionally.
// ---------------------------------------------------------------------------

export type BannerTone = "info" | "caution" | "danger" | "success";

// Only the border, the wash and the ICON carry the tone. The text itself stays
// `text-foreground`: a paragraph set in amber on an amber tint is decorative
// rather than legible, and legibility is the entire point of replacing the grey
// sentences these came from. `danger` is the one exception — a failure earns
// coloured text, and it keeps ErrorBanner's exact palette.
const TONES: Record<BannerTone, { icon: LucideIcon; className: string }> = {
  // A neutral fact worth noticing: how a screen works, what a number means.
  info: {
    icon: Info,
    className: "border-info/40 bg-info/10 [&>svg]:text-info",
  },
  // Something is now constrained, or has not happened yet. The commonest case
  // here: a window that has closed, or a change waiting to be applied.
  caution: {
    icon: AlertTriangle,
    className: "border-warning/50 bg-warning/10 [&>svg]:text-warning",
  },
  // Something is wrong or lost.
  danger: {
    icon: OctagonAlert,
    className: "border-destructive/50 bg-destructive/10 text-destructive [&>svg]:text-destructive",
  },
  // Something finished and is now true.
  success: {
    icon: CheckCircle2,
    className: "border-success/40 bg-success/10 [&>svg]:text-success",
  },
};

export function Banner({
  tone = "info",
  title,
  children,
  className,
  icon,
}: {
  tone?: BannerTone;
  /** Optional lead-in, set in medium weight above the body. */
  title?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  /** Override the tone's icon where a more specific one says more. */
  icon?: LucideIcon;
}) {
  if (!children && !title) return null;
  const { icon: ToneIcon, className: toneClass } = TONES[tone];
  const Icon = icon ?? ToneIcon;

  return (
    <div
      // Not role="alert": these are standing facts about the screen, not
      // interruptions, and a screen reader announcing every one of them on load
      // is its own kind of noise. ErrorBanner keeps the alert role, because a
      // failure IS an interruption.
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm text-foreground",
        toneClass,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && "text-muted-foreground")}>{children}</div>}
      </div>
    </div>
  );
}
