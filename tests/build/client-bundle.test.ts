import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Nothing the browser loads may reach the database client or a server-only
// module. `next build` refuses it, but only after minutes, and neither the type
// check nor any other test notices. Follows real imports (types are erased) from
// every "use client" file; a "use server" file is where the browser stops.
// ---------------------------------------------------------------------------

const ROOT = path.resolve(import.meta.dirname, "../..");
const SERVER = [/^server-only$/, /^node:/, /lib[\\/]generated[\\/]prisma[\\/]client\.ts$/];

const sources = ["app", "components", "modules", "lib"].flatMap((dir) =>
  (fs.readdirSync(path.join(ROOT, dir), { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("generated"))
    .map((f) => path.join(ROOT, dir, f)),
);

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx"), base].find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) ?? null;
}

type Module = { directive: string | null; imports: string[] };
const parsed = new Map<string, Module>();

function read(file: string): Module {
  const known = parsed.get(file);
  if (known) return known;
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const first = source.statements[0];
  const directive = first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) ? first.expression.text : null;
  const imports: string[] = [];
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const clause = s.importClause;
      const named = clause?.namedBindings;
      const typesOnly =
        clause?.isTypeOnly ||
        (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly));
      if (!typesOnly) imports.push(s.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(s) && !s.isTypeOnly && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) {
      imports.push(s.moduleSpecifier.text);
    }
  }
  const found = { directive, imports };
  parsed.set(file, found);
  return found;
}

/** The first way from `start` to something only the server has, or null. */
function wayToServer(start: string): string[] | null {
  const seen = new Set([start]);
  const queue: string[][] = [[start]];
  while (queue.length) {
    const trail = queue.shift()!;
    const file = trail[trail.length - 1];
    for (const spec of read(file).imports) {
      const target = resolve(file, spec) ?? spec;
      if (SERVER.some((s) => s.test(target))) return [...trail, target];
      if (!path.isAbsolute(target) || seen.has(target) || target.includes("generated") || !/\.tsx?$/.test(target)) continue;
      seen.add(target);
      if (read(target).directive !== "use server") queue.push([...trail, target]);
    }
  }
  return null;
}

describe("what the browser loads", () => {
  it("never reaches the database client or a server-only module", () => {
    const clients = sources.filter((f) => read(f).directive === "use client");
    expect(clients.length).toBeGreaterThan(100);
    const ways = clients.map(wayToServer).filter((w): w is string[] => w !== null);
    const short = ways.map((w) => w.map((f) => path.relative(ROOT, f).replaceAll("\\", "/") || f).join(" > "));
    expect([...new Set(short)]).toEqual([]);
  });
});
