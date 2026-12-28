// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

const close = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({}));
const reopen = vi.fn<(...args: unknown[]) => Promise<object>>(async () => ({ errors: { reason: ["REQUIRED"] } }));
vi.mock("@/modules/books/actions", () => ({
  closePeriodAction: (...args: unknown[]) => close(...args),
  reopenPeriodAction: (...args: unknown[]) => reopen(...args),
}));

const { ClosePeriodButton } = await import("@/components/books/close-period-button");
const { ReopenPeriodButton } = await import("@/components/books/reopen-period-button");

let container: HTMLDivElement;
let root: Root;

async function render(node: React.ReactNode) {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        {node}
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  close.mockClear();
  reopen.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(label))!;

describe("ClosePeriodButton", () => {
  it("close is disabled while a check fails", async () => {
    await render(
      <ClosePeriodButton
        period="2026-03"
        checks={[
          { key: "mode", ok: true },
          { key: "checks", ok: false, code: "CHECKS_FAILED", detail: "Cash (2)" },
        ]}
      />,
    );
    const b = button("Close month");
    expect(b).toBeTruthy();
    expect(b.disabled).toBe(true);
    await act(async () => b.click());
    expect(close).not.toHaveBeenCalled();
  });

  it("is enabled, behind a confirmation, once every check passes", async () => {
    await render(
      <ClosePeriodButton
        period="2026-03"
        checks={[
          { key: "mode", ok: true },
          { key: "checks", ok: true },
        ]}
      />,
    );
    const b = button("Close month");
    expect(b.disabled).toBe(false);
    // ConfirmAction forces the trigger to a plain button: it asks before it closes.
    expect(b.type).toBe("button");
  });
});

describe("ReopenPeriodButton", () => {
  it("reopen needs a reason and Enter does not submit", async () => {
    await render(<ReopenPeriodButton period="2026-03" />);
    const input = container.querySelector<HTMLInputElement>('input[name="reason"]')!;
    expect(input).toBeTruthy();

    // No reason: no confirmation to skip past, the server says REQUIRED.
    expect(button("Reopen").type).toBe("submit");

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "late invoice");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // With a reason, the button opens the confirmation instead of submitting.
    expect(button("Reopen").type).toBe("button");

    const press = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      input.dispatchEvent(press);
    });
    expect(press.defaultPrevented).toBe(true);
    expect(reopen).not.toHaveBeenCalled();
  });

  it("shows the server's refusal", async () => {
    await render(<ReopenPeriodButton period="2026-03" />);
    const form = container.querySelector("form")!;
    await act(async () => {
      form.requestSubmit();
    });
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Required.");
  });
});
