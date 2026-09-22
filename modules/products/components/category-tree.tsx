"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, ChevronLeft, Search } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Input } from "@/components/ui/input";
import { fill } from "@/components/dashboard/format";
import { cn } from "@/lib/utils";
import { CategoryDialog, DeleteOrMergeDialog } from "./catalog-dialogs";

// ---------------------------------------------------------------------------
// The categories as the tree they are (2026-09-22 redesign). The table this
// replaced flattened the tree and then spent two columns — "Parent" and
// "Level" — restating what the indent already showed, and paginated it, so a
// page boundary could split a parent from its children.
// ---------------------------------------------------------------------------

export type TreeNode = {
  id: string;
  name: string;
  nameEn: string | null;
  parentId: string | null;
  depth: number;
  productCount: number;
};

export function CategoryTree({ nodes, canManage }: { nodes: TreeNode[]; canManage: boolean }) {
  const { locale, dict } = useI18n();
  const c = dict.products.catalog;
  const t = dict.products.categories;
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const childrenOf = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const n of nodes) {
      if (n.parentId) map.set(n.parentId, [...(map.get(n.parentId) ?? []), n.id]);
    }
    return map;
  }, [nodes]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  /** `id` and everything beneath it — what it may not be moved under or merged into. */
  const subtree = (id: string) => {
    const out = new Set([id]);
    const stack = [id];
    while (stack.length) {
      for (const child of childrenOf.get(stack.pop()!) ?? []) {
        out.add(child);
        stack.push(child);
      }
    }
    return out;
  };

  const label = (n: TreeNode) => (locale === "en" ? n.nameEn || n.name : n.name);

  // A search shows every match WITH the path down to it, whatever is folded:
  // a match under a collapsed parent that stayed hidden would read as no match.
  const term = q.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!term) {
      const hidden = new Set<string>();
      for (const n of nodes) {
        if (n.parentId && (hidden.has(n.parentId) || collapsed.has(n.parentId))) hidden.add(n.id);
      }
      return nodes.filter((n) => !hidden.has(n.id));
    }
    const keep = new Set<string>();
    for (const n of nodes) {
      if (n.name.toLowerCase().includes(term) || n.nameEn?.toLowerCase().includes(term)) {
        for (let cur: TreeNode | undefined = n; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
          keep.add(cur.id);
        }
      }
    }
    return nodes.filter((n) => keep.has(n.id));
  }, [nodes, term, collapsed, byId]);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const parents = [...childrenOf.keys()];
  const Closed = locale === "ar" ? ChevronLeft : ChevronRight;

  if (nodes.length === 0) return <p className="text-muted-foreground">{t.empty}</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={c.searchCategories}
            className="ps-9"
          />
        </div>
        {parents.length > 0 && !term && (
          <button
            type="button"
            onClick={() => setCollapsed(collapsed.size > 0 ? new Set() : new Set(parents))}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            {collapsed.size > 0 ? c.expandAll : c.collapseAll}
          </button>
        )}
      </div>

      <ul className="divide-y rounded-lg border">
        {shown.map((n) => {
          const kids = childrenOf.get(n.id) ?? [];
          const isOpen = !collapsed.has(n.id) || Boolean(term);
          const blocked = subtree(n.id);
          const options = nodes
            .filter((o) => !blocked.has(o.id))
            .map((o) => ({ id: o.id, name: o.name, nameEn: o.nameEn, depth: o.depth }));
          return (
            <li key={n.id} className="flex items-center gap-2 px-3 py-2 hover:bg-muted/40">
              <div className="flex min-w-0 flex-1 items-center gap-1.5" style={{ paddingInlineStart: n.depth * 24 }}>
                {kids.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => toggle(n.id)}
                    aria-expanded={isOpen}
                    aria-label={label(n)}
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    {isOpen ? <ChevronDown className="size-4" /> : <Closed className="size-4" />}
                  </button>
                ) : (
                  <span className="w-5" />
                )}
                <span className={cn("truncate", n.depth === 0 && "font-medium")}>{n.name}</span>
                {n.nameEn && (
                  <span className="truncate text-sm text-muted-foreground" dir="ltr">
                    {n.nameEn}
                  </span>
                )}
                {kids.length > 0 && !isOpen && (
                  <span className="text-xs text-muted-foreground">
                    · {fill(c.subCount, { n: String(kids.length) })}
                  </span>
                )}
              </div>
              {/* The count is a way in: these are the products, one click away. */}
              <Link
                href={`/products?category=${n.id}`}
                title={c.viewProducts}
                className={cn(
                  "min-w-10 rounded px-2 py-0.5 text-end text-sm tabular-nums hover:bg-muted",
                  n.productCount === 0 && "text-muted-foreground",
                )}
              >
                {n.productCount}
              </Link>
              {canManage && (
                <div className="flex items-center">
                  <CategoryDialog
                    mode={{ kind: "edit" }}
                    category={n}
                    parents={options}
                  />
                  <DeleteOrMergeDialog
                    kind="category"
                    id={n.id}
                    name={n.name}
                    products={n.productCount}
                    subCategories={kids.length}
                    mergeOptions={options.map((o) => ({
                      id: o.id,
                      label: `${"— ".repeat(o.depth)}${locale === "en" ? o.nameEn || o.name : o.name}`,
                    }))}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
