"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/**
 * One of a part's lookup numbers — alt, OEM, barcode — as a chip that copies
 * itself. These are what gets pasted into a supplier's catalogue or a WhatsApp
 * message, and selecting a monospace string inside a label by hand is fiddly.
 */
export function CopyChip({
  label,
  value,
  copyLabel,
  copiedLabel,
}: {
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      title={copied ? copiedLabel : copyLabel}
      aria-label={`${copyLabel} ${label} ${value}`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => {},
        );
      }}
      className="inline-flex items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1 text-sm hover:border-ring"
    >
      <span className="text-muted-foreground">{label}</span>
      {/* Part numbers are Latin however the page runs. */}
      <bdi dir="ltr" className="font-mono font-medium">
        {value}
      </bdi>
      <Icon className={copied ? "size-3.5 text-success" : "size-3.5 text-muted-foreground"} />
    </button>
  );
}
