"use client";

import { useState } from "react";

/**
 * Freezes the server-rendered values a form starts from.
 *
 * These forms are uncontrolled: the DOM owns what the user typed, and
 * `defaultValue`/`defaultChecked` only seed it on mount. A server action that
 * calls `revalidatePath` re-renders the page and pushes fresh props into the
 * still-mounted form, so the defaults change under a component that has long
 * since stopped reading them. React silently ignores the new values; Base UI
 * notices and warns about an uncontrolled field whose default moved.
 *
 * Snapshotting on first render makes the intent explicit — the defaults are a
 * mount-time seed, not live data. Behaviour is unchanged; a real refresh comes
 * from remounting (navigating back to the page), as it already did.
 */
export function useInitial<T>(initial: T): T {
  const [snapshot] = useState(initial);
  return snapshot;
}
