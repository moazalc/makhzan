import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// Database lifecycle for the suite. Every test starts from an empty schema so
// no test can depend on another's leftovers — the classic source of a suite that
// passes in order and fails in isolation.
//
// Why DELETE and not TRUNCATE: measured on this schema (45 tables), one
// `TRUNCATE … RESTART IDENTITY CASCADE` costs ~1.3s, while `DELETE FROM` across
// every table costs ~2ms — TRUNCATE pays a per-relation file-truncation and
// fsync cost that dwarfs the data on a test database. Over a few hundred tests
// that is the difference between a suite people run and one they skip.
//
// Two consequences handled below:
//   • DELETE respects foreign keys, so the order matters → dependency-ordered.
//   • DELETE doesn't reset sequences. Irrelevant here: no model uses
//     `@default(autoincrement())`, and human refs (P0001, INV-2026-0001) are
//     derived from existing rows, not from a sequence.
// ---------------------------------------------------------------------------

let plan: { ordered: string[]; cyclic: string[] } | null = null;

/**
 * Orders tables so that every table comes before the tables it points at
 * (children first), which is the order DELETE needs. Tables caught in a foreign
 * key cycle can't be ordered and are returned separately for a group TRUNCATE.
 */
async function deletionPlan() {
  if (plan) return plan;

  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    select tablename from pg_tables
    where schemaname = 'public' and tablename <> '_prisma_migrations'
  `;
  const edges = await prisma.$queryRaw<{ child: string; parent: string }[]>`
    select
      child_class.relname  as child,
      parent_class.relname as parent
    from pg_constraint c
    join pg_class child_class  on child_class.oid  = c.conrelid
    join pg_class parent_class on parent_class.oid = c.confrelid
    join pg_namespace n        on n.oid = child_class.relnamespace
    where c.contype = 'f' and n.nspname = 'public'
  `;

  const names = tables.map((t) => t.tablename);
  // dependsOn[child] = set of parents that must be emptied AFTER the child.
  const dependsOn = new Map<string, Set<string>>(names.map((n) => [n, new Set()]));
  for (const { child, parent } of edges) {
    // A self-reference (ProductCategory.parentId) needs no ordering: a single
    // DELETE removes referencing and referenced rows in the same statement.
    if (child === parent) continue;
    dependsOn.get(child)?.add(parent);
  }

  // Kahn's algorithm, emitting a table once nothing left un-emitted points at it.
  const ordered: string[] = [];
  const remaining = new Set(names);
  let progress = true;
  while (remaining.size > 0 && progress) {
    progress = false;
    for (const table of [...remaining]) {
      // A table is safe to empty once nothing still-populated references it.
      const referencedByRemaining = [...remaining].some(
        (other) => other !== table && dependsOn.get(other)?.has(table),
      );
      if (!referencedByRemaining) {
        ordered.push(table);
        remaining.delete(table);
        progress = true;
      }
    }
  }

  // Anything left is in a cycle (mutually-referencing tables). TRUNCATE handles
  // a cycle in one statement; keeping the group small keeps it cheap.
  plan = { ordered, cyclic: [...remaining] };
  return plan;
}

/** Empty every table, cheaply. Call in `beforeEach`. */
export async function resetDb(): Promise<void> {
  const { ordered, cyclic } = await deletionPlan();

  // One round-trip for the whole schema. The journal tables refuse DELETE and
  // TRUNCATE (immutable once posted) unless this transaction sets
  // makhzan.ledger_purge. SET LOCAL ends with the COMMIT, so the purge can never
  // stay on for a test's own statements.
  const statements: string[] = [];
  if (cyclic.length > 0) {
    const quoted = cyclic.map((t) => `"public"."${t}"`).join(", ");
    statements.push(`TRUNCATE TABLE ${quoted} CASCADE`);
  }
  statements.push(...ordered.map((t) => `DELETE FROM "public"."${t}"`));

  if (statements.length > 0) {
    try {
      await prisma.$executeRawUnsafe(`BEGIN; SET LOCAL makhzan.ledger_purge = 'on'; ${statements.join("; ")}; COMMIT`);
    } catch (err) {
      // A failed statement leaves the pooled connection inside an aborted
      // transaction; clear it before the next test borrows it.
      await prisma.$executeRawUnsafe("ROLLBACK").catch(() => {});
      throw err;
    }
  }

  await seedExchangeRates();
}

/** The company past its first-run setup, for what refuses to run before it. */
export async function finishSetup(): Promise<void> {
  const setupCompletedAt = new Date();
  await prisma.appSettings.upsert({ where: { id: "app" }, create: { id: "app", setupCompletedAt }, update: { setupCompletedAt } });
}

/**
 * Opening exchange rates, as a company that finished its setup has. Without them `rateOn` refuses to guess — correctly —
 * and every test that moves foreign-currency money fails on NO_RATE rather than
 * on the invariant it was written to check.
 *
 * Deliberately effective from the epoch, so any test date is covered. A test
 * that cares about a SPECIFIC rate records its own newer row, which wins by
 * `rateOn`'s latest-at-or-before rule.
 */
export async function seedExchangeRates(): Promise<void> {
  await prisma.currencyRate.createMany({
    data: [
      { currency: "LYD", effectiveFrom: new Date("1970-01-01T00:00:00.000Z"), rateToMain: "0.2" },
      { currency: "AED", effectiveFrom: new Date("1970-01-01T00:00:00.000Z"), rateToMain: "0.272" },
    ],
    skipDuplicates: true,
  });
}

/**
 * Reflects the code's permission catalog into the `Permission` table, the way
 * prisma/seed-rbac.ts does for a real database. Needed by anything that assigns
 * permissions to a role, since RolePermission references Permission by FK.
 */
export async function seedPermissions(): Promise<void> {
  const { PERMISSION_KEYS, PERMISSIONS } = await import("@/lib/rbac/permissions");
  await prisma.permission.createMany({
    data: PERMISSION_KEYS.map((key) => ({ key, description: PERMISSIONS[key] })),
    skipDuplicates: true,
  });
}

export { prisma };
