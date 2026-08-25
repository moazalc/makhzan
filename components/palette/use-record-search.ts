"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useKBar, useRegisterActions, type Action } from "kbar";
import { useDict } from "@/components/providers/i18n-provider";
import { MIN_QUERY_LENGTH, type SearchResponse } from "@/modules/search/types";

/** Quiet period before asking the server, so a typed word is one request. */
const DEBOUNCE_MS = 250;

/**
 * Feeds the palette with records — products, parties, invoices, accounts and
 * the rest — matching whatever is typed.
 *
 * The query runs on the server because these tables are unbounded and because
 * that is where the read rules live: `searchAll` skips every entity the viewer
 * may not read, so this can never surface something the owning page would
 * refuse to show.
 */
export function useRecordSearch() {
  const router = useRouter();
  const dict = useDict();
  const t = dict.palette;

  // kbar owns the input, so the typed value is read back out of its store.
  const { searchQuery } = useKBar((state) => ({ searchQuery: state.searchQuery }));
  const search = searchQuery ?? "";

  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // The response is stored WITH the query it answers. Keeping only the response
  // meant that when a request was aborted or failed, the previous query's hits
  // stayed on screen under the new query — the palette confidently answering a
  // question nobody asked. Pairing them lets the memo below simply ignore an
  // answer that no longer matches, with no state to clear.
  const [answer, setAnswer] = useState<{ q: string; data: SearchResponse } | null>(
    null,
  );

  useEffect(() => {
    const q = debounced.trim();
    if (q.length < MIN_QUERY_LENGTH) return;

    // Aborted on the next keystroke: without this, a slow early request can
    // land after a fast later one and repopulate the list with stale hits.
    const controller = new AbortController();
    fetch(`/api/search?q=${encodeURIComponent(q)}`, {
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: SearchResponse | null) => {
        if (data) setAnswer({ q, data });
      })
      // An abort is the normal path, and a failed search should leave the
      // palette's navigation actions working rather than throwing over them.
      .catch(() => {});

    return () => controller.abort();
  }, [debounced]);

  const actions = useMemo<Action[]>(() => {
    const q = debounced.trim();
    if (q.length < MIN_QUERY_LENGTH || answer?.q !== q) return [];

    return answer.data.groups.flatMap((group) =>
      group.hits.map<Action>((hit) => ({
        id: `hit-${group.type}-${hit.id}`,
        name: hit.title,
        subtitle: hit.subtitle ?? undefined,
        section: t.sections[group.type],
        // These rows were already matched SERVER-side, sometimes on a field
        // that never appears in the title — a barcode, a vendor's own invoice
        // number. The raw query rides along as a keyword so kbar's own matcher
        // doesn't drop them a second time.
        keywords: `${q} ${hit.title} ${hit.subtitle ?? ""}`,
        perform: () => router.push(hit.href),
      })),
    );
  }, [answer, debounced, router, t]);

  useRegisterActions(actions, [actions]);
}
