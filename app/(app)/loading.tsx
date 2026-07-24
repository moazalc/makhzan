import { ListPageSkeleton } from "@/components/skeletons/page-skeletons";

// Shell-wide fallback: the topbar and sidebar stay put (they live in the layout)
// while the page segment streams in behind this list-shaped placeholder. Detail
// routes override it with their own loading.tsx.
export default function AppLoading() {
  return <ListPageSkeleton />;
}
