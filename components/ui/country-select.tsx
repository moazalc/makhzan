"use client";

import { useMemo } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";
import { countryOptions } from "@/lib/countries";

// Searchable country dropdown over the full ISO 3166 list, names localized to
// the active locale via Intl.DisplayNames (see lib/countries.ts). Built on the
// Base UI Combobox so the list can be filtered by typing; a hidden input (via
// `name`) still submits the selected alpha-2 code with the enclosing form's
// FormData, keeping it a drop-in for our server-action forms. A blank value
// keeps the field optional — the clear button resets it.

type CountryOption = { value: string; label: string };

type CountrySelectProps = {
  id?: string;
  name?: string;
  /** Initial alpha-2 country code (e.g. "LY"). */
  defaultValue?: string;
  disabled?: boolean;
  className?: string;
};

export function CountrySelect({
  id,
  name,
  defaultValue,
  disabled,
  className,
}: CountrySelectProps) {
  const { locale, dict } = useI18n();
  const t = dict.countrySelect;
  const options = useMemo<CountryOption[]>(
    () => countryOptions(locale).map((c) => ({ value: c.code, label: c.name })),
    [locale],
  );
  // Base UI matches the selected value by reference, so hand it the actual item
  // object (not just the code string) that lives in `options`.
  const defaultItem = useMemo(
    () => options.find((o) => o.value === defaultValue) ?? null,
    [options, defaultValue],
  );

  return (
    <Combobox.Root
      items={options}
      name={name}
      defaultValue={defaultItem}
      disabled={disabled}
    >
      <div className={cn("relative", className)}>
        <Combobox.Input
          id={id}
          placeholder={t.placeholder}
          className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent py-1 ps-2.5 pe-14 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm dark:bg-input/30"
        />
        <div className="absolute inset-y-0 end-1.5 flex items-center gap-0.5">
          <Combobox.Clear
            aria-label={t.clear}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </Combobox.Clear>
          <Combobox.Trigger
            aria-label={t.placeholder}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
          >
            <ChevronDownIcon className="size-4" />
          </Combobox.Trigger>
        </div>
      </div>

      <Combobox.Portal>
        <Combobox.Positioner
          sideOffset={4}
          className="isolate z-50 outline-none"
        >
          <Combobox.Popup className="z-50 max-h-[min(var(--available-height),18rem)] w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <Combobox.Empty className="px-2 py-4 text-center text-sm text-muted-foreground">
              {t.empty}
            </Combobox.Empty>
            <Combobox.List>
              {(item: CountryOption) => (
                <Combobox.Item
                  key={item.value}
                  value={item}
                  className="relative flex cursor-default items-center gap-1.5 rounded-md py-1 pe-8 ps-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  {item.label}
                  <Combobox.ItemIndicator className="absolute end-2 flex items-center">
                    <CheckIcon className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
