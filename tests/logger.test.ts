import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";
import { ForbiddenError } from "@/lib/rbac/enforce";

// ---------------------------------------------------------------------------
// Logging is only useful if it is safe to leave on, so the properties under test
// are the ones that make it safe: secrets never reach the output, and nothing a
// service might hand it (Decimal, Error, a cycle) can throw inside a log call.
// A logger that crashes while reporting an error hides the original failure.
// ---------------------------------------------------------------------------

const lines: string[] = [];

beforeEach(() => {
  lines.length = 0;
  // The suite runs with LOG_LEVEL=silent; override it for this file only.
  vi.stubEnv("LOG_LEVEL", "debug");
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const parsed = () => lines.map((line) => JSON.parse(line));

describe("logger", () => {
  it("writes one JSON object per line with level, message and timestamp", () => {
    logger.info("hello", { answer: 42 });

    expect(lines).toHaveLength(1);
    expect(lines[0].endsWith("\n")).toBe(true);
    const [line] = parsed();
    expect(line.level).toBe("info");
    expect(line.msg).toBe("hello");
    expect(line.answer).toBe(42);
    expect(Number.isNaN(Date.parse(line.at))).toBe(false);
  });

  it("respects LOG_LEVEL", () => {
    vi.stubEnv("LOG_LEVEL", "warn");
    logger.debug("nope");
    logger.info("nope");
    logger.warn("yes");
    logger.error("yes");
    expect(parsed().map((line) => line.level)).toEqual(["warn", "error"]);
  });

  it("LOG_LEVEL=silent suppresses everything", () => {
    vi.stubEnv("LOG_LEVEL", "silent");
    logger.debug("x");
    logger.info("x");
    logger.warn("x");
    logger.error("x");
    expect(lines).toHaveLength(0);
  });

  it("sends warn and error to stderr, the rest to stdout", () => {
    logger.info("out");
    expect(process.stdout.write).toHaveBeenCalledTimes(1);
    logger.error("err");
    expect(process.stderr.write).toHaveBeenCalledTimes(1);
  });

  it("REDACTS secrets by key name, at any depth, case-insensitively", () => {
    // The property that makes it safe to log a whole input object.
    logger.info("signup", {
      email: "user@example.test",
      password: "hunter2",
      Token: "abc",
      user: { name: "n", passwordHash: "$2a$..." },
      nested: { deep: { SESSIONTOKEN: "leak" } },
    });

    const [line] = parsed();
    expect(line.email).toBe("user@example.test");
    expect(line.password).toBe("[REDACTED]");
    expect(line.Token).toBe("[REDACTED]");
    expect(line.user.passwordHash).toBe("[REDACTED]");
    expect(line.nested.deep.SESSIONTOKEN).toBe("[REDACTED]");
    // And nothing secret survives anywhere in the serialized line.
    expect(lines[0]).not.toContain("hunter2");
    expect(lines[0]).not.toContain("$2a$");
    expect(lines[0]).not.toContain("leak");
  });

  it("serializes an Error with its name, message and custom fields", () => {
    logger.error("boom", { error: new ForbiddenError("invoices:validate") });

    const [line] = parsed();
    expect(line.error.name).toBe("ForbiddenError");
    expect(line.error.message).toContain("invoices:validate");
    // ForbiddenError.permission must survive — Phase 1's audit log needs it.
    expect(line.error.permission).toBe("invoices:validate");
    expect(typeof line.error.stack).toBe("string");
  });

  it("serializes a Prisma Decimal as its value, not an empty object", () => {
    // JSON.stringify(new Decimal(1)) is "{}" — logging money as {} would make
    // every ledger log line useless.
    logger.info("money", { amount: new Prisma.Decimal("1234.56") });
    expect(parsed()[0].amount).toBe("1234.56");
  });

  it("survives a circular reference instead of throwing", () => {
    const cycle: Record<string, unknown> = { name: "root" };
    cycle.self = cycle;

    expect(() => logger.info("cycle", { cycle })).not.toThrow();
    expect(parsed()[0].cycle.self).toBe("[CIRCULAR]");
  });

  it("truncates runaway nesting rather than recursing forever", () => {
    let deep: Record<string, unknown> = { end: true };
    for (let i = 0; i < 40; i++) deep = { deep };
    expect(() => logger.info("deep", { deep })).not.toThrow();
    expect(lines[0]).toContain("[MAX_DEPTH]");
  });

  it("child() merges its bindings into every line", () => {
    const bound = logger.child({ requestId: "req-1", module: "invoices" });
    bound.info("first");
    bound.warn("second", { module: "override" });

    const [first, second] = parsed();
    expect(first.requestId).toBe("req-1");
    expect(first.module).toBe("invoices");
    expect(second.requestId).toBe("req-1");
    // Per-call fields win over bindings.
    expect(second.module).toBe("override");
  });

  it("handles undefined, null, bigint and Date values", () => {
    logger.info("mixed", {
      nothing: null,
      missing: undefined,
      big: BigInt(10),
      when: new Date("2026-07-25T00:00:00.000Z"),
    });
    const [line] = parsed();
    expect(line.nothing).toBeNull();
    expect(line.big).toBe("10");
    expect(line.when).toBe("2026-07-25T00:00:00.000Z");
  });
});
