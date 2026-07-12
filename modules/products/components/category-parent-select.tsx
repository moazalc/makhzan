"use client";

import { useMemo } from "react";
import { Select } from "@base-ui/react/select";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";

// Parent-category picker for the new-category form. Built on the Base UI Select
// (a custom popover) rather than a native <select>: the native option list
// renders unstyled/blank under our RTL Arabic theme, and a real popup also lets
// us indent children with logical padding instead of collapsible spaces. A
// hidden input (via `name`) still submits the selected id with the form's
// FormData, so it stays a drop-in for our server-action forms.

export type CategoryParentOption = {
  id: string;
  name: string;
  nameEn: string | null;
  depth: number;
};

export function CategoryParentSelect({
  id,
  name,
  options,
  defaultValue = "",
  className,
}: {
  id?: string;
  name?: string;
  options: CategoryParentOption[];
  /** Selected category id, or "" for no parent (top level). */
  defaultValue?: string;
  className?: string;
}) {
  const { locale, dict } = useI18n();
  const t = dict.products.categories;

  // Show the name in the active locale, falling back to the Arabic name when no
  // English one is set.
  const label = (c: CategoryParentOption) =>
    locale === "en" ? c.nameEn || c.name : c.name;

  // Base UI renders the trigger's selected label from this value→label map.
  const items = useMemo(() => {
    const map: Record<string, string> = { "": t.noParent };
    for (const c of options) map[c.id] = label(c);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, t.noParent, locale]);

  return (
    <Select.Root items={items} name={name} defaultValue={defaultValue}>
      <Select.Trigger
        id={id}
        className={cn(
          "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 py-1 text-start text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50 md:text-sm dark:bg-input/30",
          className,
        )}
      >
        <Select.Value />
        <Select.Icon className="shrink-0 text-muted-foreground">
          <ChevronsUpDownIcon className="size-4" />
        </Select.Icon>
      </Select.Trigger>

      <Select.Portal>
        <Select.Positioner sideOffset={4} className="isolate z-50 outline-none">
          <Select.Popup className="z-50 max-h-[min(var(--available-height),18rem)] w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <ParentItem value="" text={t.noParent} />
            {options.map((c) => (
              <ParentItem
                key={c.id}
                value={c.id}
                text={label(c)}
                style={{ paddingInlineStart: 8 + c.depth * 16 }}
              />
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

function ParentItem({
  value,
  text,
  style,
}: {
  value: string;
  text: string;
  style?: React.CSSProperties;
}) {
  return (
    <Select.Item
      value={value}
      style={style}
      className="relative flex cursor-default items-center gap-1.5 rounded-md py-1 pe-8 ps-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
    >
      <Select.ItemText>{text}</Select.ItemText>
      <Select.ItemIndicator className="absolute end-2 flex items-center">
        <CheckIcon className="size-4" />
      </Select.ItemIndicator>
    </Select.Item>
  );
}
