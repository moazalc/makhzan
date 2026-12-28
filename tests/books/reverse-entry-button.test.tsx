// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

const reverse = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({}));
vi.mock("@/modules/books/actions", () => ({
  reverseManualEntryAction: (...args: unknown[]) => reverse(...args),
}));

const { ReverseEntryButton } = await import("@/components/books/reverse-entry-button");

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reverse.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <ReverseEntryButton entryId="e1" />
      </I18nProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ReverseEntryButton", () => {
  it("Enter in the reason box does not submit past the confirmation", async () => {
    const input = container.querySelector<HTMLInputElement>('input[name="reason"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "wrong account");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const press = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      input.dispatchEvent(press);
    });
    expect(press.defaultPrevented).toBe(true);
    expect(reverse).not.toHaveBeenCalled();
  });
});
