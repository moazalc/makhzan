import path from "node:path";
import { defineConfig } from "vitest/config";

// Integration-first test setup: these tests run the real service layer against a
// real PostgreSQL database (`.env.test`), because the invariants worth testing
// here — no negative stock, no overdraft, paid-status derived from allocations —
// live in SQL transactions and cannot be proven against a mocked client.
//
// The database is shared mutable state, so the suite runs strictly serially:
// one fork, no file parallelism. Speed is not the constraint; a truncate between
// tests costs microseconds on a dataset this size.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    // Migrations on a cold database, plus per-file truncation, need headroom.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: "v8",
      include: ["modules/**/*.ts", "lib/**/*.ts"],
      exclude: ["lib/generated/**", "**/*.d.ts", "modules/**/components/**"],
    },
  },
  resolve: {
    alias: [
      // Mirrors tsconfig `paths`. A regex (not a bare "@" string) so it can't
      // also swallow package names like "@vitest/coverage-v8".
      { find: /^@\/(.*)$/, replacement: path.resolve(import.meta.dirname, "$1") },
      // `server-only` throws on import outside a React Server Component. Every
      // service starts with it, so it's stubbed out for the test runner.
      {
        find: /^server-only$/,
        replacement: path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
      },
    ],
  },
});
