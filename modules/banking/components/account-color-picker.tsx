"use client";

import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";
import { ACCOUNT_COLORS, ACCOUNT_COLOR_SPEC } from "../colors";

// A row of swatches, backed by native radios so the value submits with the
// enclosing server-action form like every other field — no client state.
// "No colour" is a first-class choice (and the default), not the absence of one:
// an account is allowed to stay unpainted, and the user needs a way back.
export function AccountColorPicker({ defaultValue }: { defaultValue?: string }) {
  const { locale, dict } = useI18n();
  const t = dict.banking;

  return (
    <div role="radiogroup" aria-label={t.fields.color} className="flex flex-wrap gap-2">
      <label
        className="cursor-pointer"
        title={t.fields.colorNone}
      >
        <input
          type="radio"
          name="color"
          value=""
          defaultChecked={!defaultValue}
          className="peer sr-only"
        />
        <span
          className={cn(
            "flex size-8 items-center justify-center rounded-full border border-dashed border-input",
            "text-xs text-muted-foreground transition-colors",
            "peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
            "peer-checked:border-solid peer-checked:border-foreground peer-checked:text-foreground",
          )}
          aria-hidden
        >
          —
        </span>
        <span className="sr-only">{t.fields.colorNone}</span>
      </label>

      {ACCOUNT_COLORS.map((value) => {
        const spec = ACCOUNT_COLOR_SPEC[value];
        const label = spec.label[locale];
        return (
          <label key={value} className="cursor-pointer" title={label}>
            <input
              type="radio"
              name="color"
              value={value}
              defaultChecked={defaultValue === value}
              className="peer sr-only"
            />
            {/* The ring (not a fill change) marks the selection, so the swatch
                itself always shows the true colour. */}
            <span
              className={cn(
                "flex size-8 items-center justify-center rounded-full ring-1 ring-black/10 transition-all dark:ring-white/25",
                "peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                "peer-checked:ring-2 peer-checked:ring-foreground peer-checked:ring-offset-2 peer-checked:ring-offset-background",
                spec.dot,
              )}
              aria-hidden
            />
            <span className="sr-only">{label}</span>
          </label>
        );
      })}
    </div>
  );
}
