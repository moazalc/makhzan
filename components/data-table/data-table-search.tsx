"use client";

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useTableUrl } from "./use-table-url";

// Debounced free-text search. Writes `?q=` (and resets to page 1) 300ms after
// the user stops typing, using router.replace so typing doesn't spam history.
export function DataTableSearch({
  value,
  placeholder,
  clearLabel,
}: {
  value: string;
  placeholder: string;
  clearLabel: string;
}) {
  const updateUrl = useTableUrl();
  const [text, setText] = useState(value);
  const [prevValue, setPrevValue] = useState(value);

  // Reset the field when the URL value changes externally (back/forward).
  // Adjusting state during render (not in an effect), per React guidance.
  if (value !== prevValue) {
    setPrevValue(value);
    setText(value);
  }

  useEffect(() => {
    // On mount and after a committed change, text === value → nothing to do.
    if (text.trim() === value) return;

    const id = setTimeout(() => {
      updateUrl({ q: text.trim() || null, page: null }, { replace: true });
    }, 300);
    return () => clearTimeout(id);
  }, [text, value, updateUrl]);

  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute inset-y-0 start-2.5 my-auto size-4 text-muted-foreground" />
      <Input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        className="px-8"
      />
      {text && (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => setText("")}
          className="absolute inset-y-0 end-2 my-auto flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
