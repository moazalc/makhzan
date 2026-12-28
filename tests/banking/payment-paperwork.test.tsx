// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// The bank slip picked on a payment form is uploaded AFTER the payment saves,
// to every ledger row the action reports — then, and only then, the form
// leaves the page. Leaving first would abandon the upload mid-flight.
// ---------------------------------------------------------------------------

const uploads: { entityId: string; name: string }[] = [];
const pushed: string[] = [];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (to: string) => pushed.push(to), replace: () => {}, refresh: () => {} }),
  usePathname: () => "/banking/transfers/new",
}));

vi.mock("@/modules/attachments/components/deferred-attachment", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/attachments/components/deferred-attachment")>();
  return {
    ...real,
    uploadDeferred: async ({ posted, file }: { posted: { entityId: string }; file: File }) => {
      uploads.push({ entityId: posted.entityId, name: file.name });
      return true;
    },
  };
});

vi.mock("@/modules/banking/actions", () => ({
  createTransferAction: async () => ({
    ok: true,
    posted: [
      { entityType: "AccountTransaction", entityId: "leg-out" },
      { entityType: "AccountTransaction", entityId: "leg-in" },
    ],
    redirectTo: "/banking/transfers",
  }),
}));

const { TransferForm } = await import("@/modules/banking/components/transfer-form");

const ACCOUNTS = ["A", "B"].map((ref, i) => ({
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
  uploads.length = 0;
  pushed.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderForm() {
  const dict = await getDictionary("en");
  await act(async () => {
    root.render(
      <I18nProvider value={{ locale: "en", dir: "ltr", dict, calendar: "gregorian", mainCurrency: "USD" }}>
        <TransferForm accounts={ACCOUNTS} />
      </I18nProvider>,
    );
  });
}

function pick(file: File) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a payment form's bank slip", () => {
  it("uploads to both legs of a transfer, then leaves for the list", async () => {
    await renderForm();
    await act(async () => pick(new File(["%PDF"], "slip.pdf", { type: "application/pdf" })));
    expect(container.textContent).toContain("slip.pdf");

    await act(async () => container.querySelector("form")!.requestSubmit());
    await act(settle);

    expect(uploads).toEqual([
      { entityId: "leg-out", name: "slip.pdf" },
      { entityId: "leg-in", name: "slip.pdf" },
    ]);
    expect(pushed).toEqual(["/banking/transfers"]);
  });

  it("with no file picked, just leaves", async () => {
    await renderForm();
    await act(async () => container.querySelector("form")!.requestSubmit());
    await act(settle);

    expect(uploads).toEqual([]);
    expect(pushed).toEqual(["/banking/transfers"]);
  });
});
