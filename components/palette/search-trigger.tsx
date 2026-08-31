"use client";

import { useSyncExternalStore } from "react";
import { useKBar } from "kbar";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDict } from "@/components/providers/i18n-provider";

/**
 * The modifier this keyboard actually has. kbar binds BOTH ⌘K and Ctrl+K, so
 * this only decides which one to advertise — and advertising ⌘ to the Windows
 * machines this is deployed on would be telling most users about a key they do
 * not have.
 *
 * `useSyncExternalStore` rather than an effect: the server has no idea what the
 * client is typing on, and this is exactly the hook for a value that differs
 * between the two — it renders the server snapshot (Ctrl, the common case on
 * these machines) and swaps to the client's during hydration, with no
 * mismatch and no state write from an effect. The subscribe callback is a
 * no-op because a keyboard does not become a Mac halfway through a session.
 */
const NEVER_CHANGES = () => () => {};

function useModifierLabel(): string {
  const isMac = useSyncExternalStore(
    NEVER_CHANGES,
    () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
    () => false,
  );
  return isMac ? "⌘" : "Ctrl";
}

/**
 * Two presentations of the same trigger: a labelled field on desktop, a plain
 * icon once the header runs out of room. Rendered by CSS rather than a media
 * query so the right one is correct during SSR.
 *
 * The field costs ~187px and appears at `lg`, not `md`: at 768px the six
 * module links beside it already use most of the row, and the two together
 * overflowed the header by ~256px.
 */
export function SearchTrigger() {
  const dict = useDict();
  const { query } = useKBar();
  const label = dict.palette.search;
  const modifier = useModifierLabel();

  return (
    <>
      <Button
        variant="outline"
        onClick={query.toggle}
        aria-label={label}
        className="relative hidden h-7 w-44 shrink-0 justify-start gap-2 pe-14 ps-2.5 text-sm font-normal text-muted-foreground shadow-none lg:inline-flex xl:w-56"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
        <kbd
          aria-hidden
          className="pointer-events-none absolute end-1.5 top-1/2 hidden h-5 -translate-y-1/2 items-center gap-0.5 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium select-none lg:flex"
        >
          {modifier} K
        </kbd>
      </Button>

      <Button
        variant="ghost"
        size="icon-sm"
        onClick={query.toggle}
        aria-label={label}
        className="lg:hidden"
      >
        <Search className="size-4" aria-hidden />
      </Button>
    </>
  );
}
