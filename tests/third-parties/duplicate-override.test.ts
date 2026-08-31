import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { asSuperAdmin } from "../helpers/auth";

// The action layer is what turns a duplicate into a WARNING rather than a
// refusal, so it is the layer that has to be tested for it. Two Next.js
// primitives have no meaning outside a request and are stubbed: `redirect`
// throws a sentinel we can assert on, and `revalidatePath` is a no-op.
const REDIRECT = "NEXT_REDIRECT";
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`${REDIRECT}:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { createThirdPartyAction } = await import("@/modules/third-parties/actions");

// ---------------------------------------------------------------------------
// Warn, then allow. The whole feature is this shape:
//
//   first submit  → duplicates found → nothing is created, the matches come
//                   back for the person to look at
//   second submit → the same form plus `confirmDuplicate` → created
//
// The second submit is deliberately NOT a different endpoint or a different
// permission. Someone who can create a party can create a party that looks
// like another one — two real customers do share a name. What the override
// costs them is having to have seen the list first, and an audit row saying
// they did.
// ---------------------------------------------------------------------------

function form(over: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set("kind", "COMPANY");
  fd.set("name", "شركة النور");
  fd.set("isCustomer", "on");
  for (const [k, v] of Object.entries(over)) fd.set(k, v);
  return fd;
}

/** Run the action, turning the redirect a successful create throws into a value. */
async function submit(fd: FormData) {
  try {
    return { state: await createThirdPartyAction({}, fd), redirected: false };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(REDIRECT)) {
      return { state: {}, redirected: true };
    }
    throw error;
  }
}

describe("creating a third party that looks like an existing one", () => {
  beforeEach(async () => {
    await resetDb();
    await asSuperAdmin();
  });

  it("creates the first one without complaint", async () => {
    const { redirected } = await submit(form());

    expect(redirected).toBe(true);
    expect(await prisma.thirdParty.count()).toBe(1);
  });

  it("refuses to create the second one silently, and says what matched", async () => {
    await submit(form());

    const { state, redirected } = await submit(form({ name: "شركه  النور" }));

    expect(redirected).toBe(false);
    expect(state.duplicates).toHaveLength(1);
    expect(state.duplicates?.[0].matchedOn).toEqual(["name"]);
    // The important half: nothing was written while the question was open.
    expect(await prisma.thirdParty.count()).toBe(1);
  });

  it("creates it on the second submit, once the warning has been seen", async () => {
    await submit(form());
    await submit(form({ name: "شركه النور" }));

    const { redirected } = await submit(
      form({ name: "شركه النور", confirmDuplicate: "1" }),
    );

    expect(redirected).toBe(true);
    expect(await prisma.thirdParty.count()).toBe(2);
  });

  it("records the override in the audit log, with what was overridden", async () => {
    // Otherwise "who deliberately created the second شركة النور, and when" is
    // unanswerable — the row looks exactly like an ordinary create.
    const first = await submit(form());
    expect(first.redirected).toBe(true);
    const existing = await prisma.thirdParty.findFirstOrThrow();

    await submit(form({ name: "شركه النور", confirmDuplicate: "1" }));

    const audit = await prisma.auditLog.findFirst({
      where: { action: "third-party.create" },
      orderBy: { at: "desc" },
    });
    expect(audit?.meta).toMatchObject({ duplicateOverride: [existing.id] });
  });

  it("leaves no override marker on an ordinary create", async () => {
    await submit(form({ name: "شركة الفجر" }));

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "third-party.create" },
    });
    expect(audit.meta ?? {}).not.toHaveProperty("duplicateOverride");
  });

  it("still reports validation errors before it reports duplicates", async () => {
    // A form that cannot be saved at all must say so rather than opening a
    // conversation about a party it was never going to create.
    await submit(form());

    const { state } = await submit(form({ name: "", kind: "COMPANY" }));

    expect(state.errors?.name).toBeDefined();
    expect(state.duplicates).toBeUndefined();
  });
});
