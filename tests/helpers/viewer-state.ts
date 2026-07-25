// Mutable holder for the viewer the mocked `@/lib/rbac/session` returns.
//
// Kept in its own module because `vi.mock` factories are hoisted above imports:
// the factory in tests/setup.ts imports this lazily so tests can swap the viewer
// between cases without re-mocking. Use the helpers in ./auth.ts, not this
// directly.
import type { CurrentUser } from "@/lib/rbac/session";

let viewer: CurrentUser | null = null;

export function currentViewer(): CurrentUser | null {
  return viewer;
}

export function setViewer(next: CurrentUser | null): void {
  viewer = next;
}
