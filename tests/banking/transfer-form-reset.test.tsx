// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// The transfer form after a REJECTED submit.
//
// React 19 calls `form.reset()` once a `<form action={fn}>` action settles —
// success or not. A controlled `<select value>` never marks its option
// `defaultSelected`, so the reset snapped both account dropdowns back to the
// first account while React state still held the user's choice. Nothing
// re-rendered, the screen showed the wrong accounts, and the next click
// submitted them: "insufficient funds", "same account", or a transfer out of
// the wrong account.
//
// Only a DOM can show this, hence happy-dom; the action is mocked to fail.
// ---------------------------------------------------------------------------

const submitted: FormData[] = [];

// The form navigates itself after a save, so it reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/",
}));

vi.mock("@/modules/banking/actions", () => ({
  createTransferAction: async (_prev: unknown, fd: FormData) => {
    submitted.push(fd);
    return { errors: { _form: ["INSUFFICIENT_FUNDS"] } };
  },
}));

const { TransferForm } = await import("@/modules/banking/components/transfer-form");

const ACCOUNTS = ["A", "B", "C"].map((ref, i) => ({
  id: `acc-${ref}`,
  ref,
  name: `Account ${ref}`,
  currency: "LYD",
  color: null,
  isDefault: i === 0,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  submitted.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const select = (name: string) =>
  container.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;

// Through the prototype's setter: assigning `.value` directly also updates
// React's value tracker, and React then sees no change and skips onChange.
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function choose(name: string, value: string) {
  const el = select(name);
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("TransferForm after a failed submit", () => {
  it("keeps the chosen accounts on screen and in the next submit", async () => {
    const dict = await getDictionary("en");
    await act(async () => {
      root.render(
        <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
          <TransferForm accounts={ACCOUNTS} />
        </I18nProvider>,
      );
    });

    await act(async () => {
      choose("fromAccountId", "acc-B");
      choose("toAccountId", "acc-C");
    });
    const form = container.querySelector("form")!;

    await act(async () => form.requestSubmit());
    expect(container.textContent).toContain(dict.banking.errors.INSUFFICIENT_FUNDS);

    expect(select("fromAccountId").value).toBe("acc-B");
    expect(select("toAccountId").value).toBe("acc-C");

    // The retry carries what the user picked, not the first account twice.
    await act(async () => form.requestSubmit());
    const retry = submitted.at(-1)!;
    expect(retry.get("fromAccountId")).toBe("acc-B");
    expect(retry.get("toAccountId")).toBe("acc-C");
  });

  it("keeps the date and note the user typed", async () => {
    const dict = await getDictionary("en");
    await act(async () => {
      root.render(
        <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
          <TransferForm accounts={ACCOUNTS} />
        </I18nProvider>,
      );
    });

    const date = container.querySelector<HTMLInputElement>('input[name="date"]')!;
    const note = container.querySelector<HTMLTextAreaElement>('textarea[name="note"]')!;
    await act(async () => {
      type(date, "2026-10-01");
      type(note, "rent");
    });

    await act(async () => container.querySelector("form")!.requestSubmit());

    expect(date.value).toBe("2026-10-01");
    expect(note.value).toBe("rent");
  });

  it("keeps the bank reference the user typed", async () => {
    const dict = await getDictionary("en");
    await act(async () => {
      root.render(
        <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
          <TransferForm accounts={ACCOUNTS} />
        </I18nProvider>,
      );
    });

    const ref = container.querySelector<HTMLInputElement>('input[name="externalRef"]')!;
    await act(async () => type(ref, "FT26294XK1"));
    await act(async () => container.querySelector("form")!.requestSubmit());

    expect(ref.value).toBe("FT26294XK1");
    expect(submitted.at(-1)!.get("externalRef")).toBe("FT26294XK1");
  });
});
