// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent } from "@/components/ui/dialog";

// ---------------------------------------------------------------------------
// Every dialog fits the screen.
//
// The popup is fixed at the centre of the viewport. With no height cap, a tall
// one — the landed-cost payment, one block per cost — grew past the top and
// bottom of the screen with nothing to scroll, and its submit button was out of
// reach. On a phone it also ran edge to edge. The cap lives on the shared
// component so no dialog can reintroduce it.
// ---------------------------------------------------------------------------

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("DialogContent", () => {
  it("caps its height to the viewport and scrolls, with a margin at the edges", async () => {
    await act(async () => {
      root.render(
        <Dialog open>
          <DialogContent className="sm:max-w-2xl">body</DialogContent>
        </Dialog>,
      );
    });

    const popup = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
    const classes = popup.className.split(/\s+/);
    expect(classes).toContain("max-h-[calc(100dvh-2rem)]");
    expect(classes).toContain("overflow-y-auto");
    expect(classes).toContain("w-[calc(100%-2rem)]");
    // A caller's own width still applies on top.
    expect(classes).toContain("sm:max-w-2xl");
  });
});
