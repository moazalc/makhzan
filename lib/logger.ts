// ---------------------------------------------------------------------------
// Structured logging. One JSON object per line to stdout, which is what Docker
// collects — no transport, no dependency, no file handling.
//
//   { "at": "...", "level": "warn", "msg": "forbidden", "requestId": "...", … }
//
// Deliberately dependency-free (no pino/winston): the only thing this needs to
// do is serialize safely and redact secrets. Swapping in a real logger later
// means reimplementing this file, not touching call sites.
//
// Correlation: every field named in `logger.child()` is merged into each line.
// The convention is `requestId` (see lib/request-context.ts), which is also
// returned to the browser as `x-request-id`, so a user report maps to log lines:
//   docker compose logs app | grep <requestId>
// ---------------------------------------------------------------------------

export const LEVELS = ["debug", "info", "warn", "error"] as const;
export type Level = (typeof LEVELS)[number];

const LEVEL_RANK: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

// `LOG_LEVEL=silent` suppresses everything. Used by the test suite, which
// deliberately triggers dozens of permission denials and would otherwise bury
// the test output in expected warnings.
const SILENT = 100;

function threshold(): number {
  const raw = process.env.LOG_LEVEL?.toLowerCase();
  if (raw === "silent") return SILENT;
  return (LEVELS as readonly string[]).includes(raw ?? "")
    ? LEVEL_RANK[raw as Level]
    : LEVEL_RANK.info;
}

/**
 * Field names whose values are replaced with "[REDACTED]" anywhere in a logged
 * object. Matched case-insensitively on the KEY, so a nested
 * `{ user: { passwordHash } }` is caught too. Redaction happens on the way out
 * rather than at call sites, because the one call site that forgets is the one
 * that leaks.
 */
const REDACT = [
  "password",
  "passwordhash",
  "newpassword",
  "currentpassword",
  "token",
  "sessiontoken",
  "secret",
  "authorization",
  "cookie",
  "apikey",
  "accesstoken",
  "refreshtoken",
];

const MAX_DEPTH = 6;

/** JSON-safe, redacted, cycle-proof. Handles the types this app actually logs. */
function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (depth > MAX_DEPTH) return "[MAX_DEPTH]";

  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean") return value;
  if (type === "bigint") return (value as bigint).toString();
  if (type === "function" || type === "symbol") return `[${type}]`;

  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      // Domain errors carry extra fields worth keeping (ForbiddenError.permission,
      // StockError.code, BankError.code, Prisma's error codes).
      ...Object.fromEntries(
        Object.entries(value as unknown as Record<string, unknown>)
          .filter(([key]) => !["name", "message", "stack"].includes(key))
          .map(([key, nested]) => [key, sanitize(nested, depth + 1, seen)]),
      ),
    };
  }

  if (typeof value === "object") {
    if (seen.has(value as object)) return "[CIRCULAR]";
    seen.add(value as object);

    if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1, seen));

    // Class instances must not be flattened into their private fields. A Prisma
    // Decimal walked with Object.entries serializes as {s,e,d} — useless, and
    // for money actively misleading. Prefer the type's own representation:
    // `toJSON()` first (Decimal returns "1234.56"), then a meaningful toString.
    const proto = Object.getPrototypeOf(value);
    if (proto && proto !== Object.prototype) {
      const toJSON = (value as { toJSON?: unknown }).toJSON;
      if (typeof toJSON === "function") {
        return sanitize((toJSON as () => unknown).call(value), depth + 1, seen);
      }
      const asString = String(value);
      if (asString !== "[object Object]") return asString;
    }

    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACT.includes(key.toLowerCase())
        ? "[REDACTED]"
        : sanitize(nested, depth + 1, seen);
    }
    return out;
  }

  return String(value);
}

export type Fields = Record<string, unknown>;

export type Logger = {
  debug(msg: string, fields?: Fields): void;
  info(msg: string, fields?: Fields): void;
  warn(msg: string, fields?: Fields): void;
  error(msg: string, fields?: Fields): void;
  /** A logger that merges `bindings` into every line it writes. */
  child(bindings: Fields): Logger;
};

function emit(level: Level, bindings: Fields, msg: string, fields?: Fields): void {
  if (LEVEL_RANK[level] < threshold()) return;

  const line = sanitize({
    at: new Date().toISOString(),
    level,
    msg,
    ...bindings,
    ...fields,
  });

  const serialized = JSON.stringify(line);
  // stderr for warn/error so a log-collector split still sees them; stdout
  // otherwise. Both are captured by `docker compose logs`.
  if (level === "warn" || level === "error") process.stderr.write(serialized + "\n");
  else process.stdout.write(serialized + "\n");
}

function make(bindings: Fields): Logger {
  return {
    debug: (msg, fields) => emit("debug", bindings, msg, fields),
    info: (msg, fields) => emit("info", bindings, msg, fields),
    warn: (msg, fields) => emit("warn", bindings, msg, fields),
    error: (msg, fields) => emit("error", bindings, msg, fields),
    child: (extra) => make({ ...bindings, ...extra }),
  };
}

export const logger = make({});
