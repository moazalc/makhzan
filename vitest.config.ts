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
    // `.tsx` too: the paper stylesheet and the bidi isolation on printed
    // documents are claims about RENDERED MARKUP, and the only honest way to
    // assert them is to render the component (see tests/documents/paper.test.tsx).
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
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
  // The app's tsconfig sets `jsx: "preserve"` for Next to consume; the test
  // runner has to actually compile it.
  esbuild: { jsx: "automatic" },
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
