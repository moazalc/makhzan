// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { PartySelect, type PartyOption } from "@/components/ui/party-select";

// ---------------------------------------------------------------------------
// The customer / vendor picker on the order builders and payment forms is found
// by typing its code or name, and a plain form still receives the picked id.
// ---------------------------------------------------------------------------

const parties: PartyOption[] = [
  { id: "p1", code: "C-001", name: "Ali Motors", currency: "LYD" },
  { id: "p2", code: "C-002", name: "Basit Parts", currency: "USD" },
  { id: "p3", code: "C-003", name: "Khaled Garage", currency: "LYD" },
];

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
  document.body.innerHTML = "";
});

// Opens the list the way a person does — clicking its arrow — then types.
async function type(el: HTMLInputElement, value: string) {
  if (!document.querySelector('[role="listbox"]')) {
    await act(async () => container.querySelector<HTMLElement>('button[aria-label="Search by code or name…"]')!.click());
  }
  el.focus();
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function Harness() {
  const [value, setValue] = useState("");
  return <PartySelect id="party" name="partyId" value={value} onChange={setValue} options={parties} />;
}

async function render() {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <form>
          <Harness />
        </form>
      </I18nProvider>,
    );
  });
  return container.querySelector<HTMLInputElement>("#party")!;
}

const options = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);

describe("PartySelect", () => {
  it("narrows the list by name or by code", async () => {
    const input = await render();
    await act(async () => await type(input, "garage"));
    expect(options()).toEqual(["C-003 · Khaled Garage (LYD)"]);

    await act(async () => await type(input, "C-002"));
    expect(options()).toEqual(["C-002 · Basit Parts (USD)"]);
  });

  it("puts the picked party's id in the form", async () => {
    const input = await render();
    await act(async () => await type(input, "basit"));
    const option = document.querySelector<HTMLElement>('[role="option"]')!;
    await act(async () => option.click());

    const hidden = container.querySelector<HTMLInputElement>('input[type="hidden"][name="partyId"]');
    expect(hidden?.value).toBe("p2");
  });
});
