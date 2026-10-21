"use client";

import { useMemo } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";

// Searchable counterparty picker — every form that picks a customer, vendor or
// counterparty. A plain <select> over every third party is unnavigable the
// moment the address book outgrows a screen, which is roughly immediately — so
// this filters by typing, on the same Base UI Combobox as
// components/ui/country-select.tsx.
//
// Both the code and the name are searchable: people look a party up by whichever
// one they happen to be holding.
//
// CONTROLLED: the caller owns the id, because every caller reacts to it (the
// builders load the party's last order, the payment form its open invoices).
// `name` adds a hidden input for a plain form post.

export type PartyOption = { id: string; code: string; name: string; currency?: string };

type Item = { value: string; label: string };

export function PartySelect({
  id,
  name,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  invalid,
  className,
}: {
  id?: string;
  name?: string;
  value: string;
  onChange: (partyId: string) => void;
  options: PartyOption[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const t = useDict().banking.manual;

  const items = useMemo<Item[]>(
    () => options.map((o) => ({
        value: o.id,
        label: `${o.code} · ${o.name}${o.currency ? ` (${o.currency})` : ""}`,
      })),
    [options],
  );
  // Base UI matches the selected value by reference, so hand it the actual item
  // object out of `items` rather than a freshly built one.
  const selected = useMemo(
    () => items.find((i) => i.value === value) ?? null,
    [items, value],
  );

  return (
    <Combobox.Root
      items={items}
      value={selected}
      onValueChange={(item: Item | null) => onChange(item?.value ?? "")}
      disabled={disabled}
    >
      {name && <input type="hidden" name={name} value={value} />}
      <div className={cn("relative", className)}>
        <Combobox.Input
          id={id}
          placeholder={placeholder ?? t.partyPlaceholder}
          aria-invalid={invalid || undefined}
          className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent py-1 ps-2.5 pe-14 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30"
        />
        <div className="absolute inset-y-0 end-1.5 flex items-center gap-0.5">
          <Combobox.Clear
            // Explicit: an unqualified <button> inside a <form> submits it.
            type="button"
            aria-label={t.partyClear}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </Combobox.Clear>
          <Combobox.Trigger
            type="button"
            aria-label={t.partyPlaceholder}
            className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
          >
            <ChevronDownIcon className="size-4" />
          </Combobox.Trigger>
        </div>
      </div>

      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50 outline-none">
          <Combobox.Popup className="z-50 max-h-[min(var(--available-height),18rem)] w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <Combobox.Empty className="px-2 py-4 text-center text-sm text-muted-foreground">
              {t.partyEmpty}
            </Combobox.Empty>
            <Combobox.List>
              {(item: Item) => (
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
