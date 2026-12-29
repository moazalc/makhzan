"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  getPriceHistoryAction,
  searchProductsAction,
  searchPurchasableProductsAction,
} from "../actions";
import type { PriceHistoryEntry } from "./price-history-tooltip";

/** One catalogue row. It flows from the server action, so it cannot drift from the service. */
export type CatalogueProduct = Awaited<ReturnType<typeof searchProductsAction>>["rows"][number];

const SEARCH_DEBOUNCE_MS = 300;

/**
 * The catalogue side of a document: what is searched, the page in view, and
 * every product seen so far, so a line keeps its name after its row scrolls out
 * of the search. The server seeds the first page.
 */
export function useCatalogue({
  buying,
  partyId,
  initialProducts,
  initialTotal,
  extraProducts,
  initialQuery,
}: {
  buying: boolean;
  /** Whose past prices to show beside each part; null for none. */
  partyId: string | null;
  initialProducts: CatalogueProduct[];
  initialTotal: number;
  extraProducts: CatalogueProduct[];
  initialQuery: string;
}) {
  const [q, setQ] = useState(initialQuery); // what is typed
  const [query, setQuery] = useState(initialQuery); // what was sent
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState(
    () => new Map([...initialProducts, ...extraProducts].map((p) => [p.id, p])),
  );
  const reqId = useRef(0);
  const firstRun = useRef(true);

  // A new search always starts again at page 1.
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(h);
  }, [q]);

  // The rising id drops an answer that a later search has overtaken.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    const search = buying ? searchPurchasableProductsAction : searchProductsAction;
    search({ q: query || undefined, page })
      .then((res) => {
        if (id !== reqId.current) return;
        setProducts(res.rows);
        setTotal(res.total);
        setKnown((prev) => new Map([...prev, ...res.rows.map((p) => [p.id, p] as const)]));
        setLoading(false);
      })
      .catch(() => {
        if (id === reqId.current) setLoading(false);
      });
  }, [buying, query, page]);

  // What this party last paid or charged: one request per party and page. Kept
  // WITH the key it was fetched for, so another party's prices are never shown.
  const [fetched, setFetched] = useState<{ key: string; map: Record<string, PriceHistoryEntry[]> } | null>(null);
  const pageIds = useMemo(() => products.map((p) => p.id).join(","), [products]);
  const historyKey = partyId && pageIds ? `${partyId}|${pageIds}` : null;
  useEffect(() => {
    if (!historyKey || !partyId) return;
    let active = true;
    getPriceHistoryAction({ partyId, productIds: pageIds.split(","), direction: buying ? "PURCHASE" : "SALE" })
      .then((map) => {
        if (active) setFetched({ key: historyKey, map });
      })
      // Only for information: a failed lookup hides the icon.
      .catch(() => {
        if (active) setFetched(null);
      });
    return () => {
      active = false;
    };
  }, [historyKey, partyId, pageIds, buying]);
  const history = historyKey && fetched?.key === historyKey ? fetched.map : undefined;

  return {
    q,
    setQ,
    page,
    setPage,
    products,
    total,
    loading,
    known,
    /** Undefined: nobody chosen yet. Empty: never traded with them. */
    historyOf: (id: string) => history && (history[id] ?? []),
  };
}
