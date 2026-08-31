import { FolderOpen } from "lucide-react";
import type { ModuleNav } from "@/lib/navigation";

// The cross-cutting module: it owns no records of its own, it is a second way
// into everybody else's. Registered after Invoices and before Settings for that
// reason — it is not part of the daily sequence of work, it is where you go
// when you cannot remember what a piece of paper was filed against.
//
// `permission` is deliberately absent, like the settings hub's. There is no
// `documents:read` key to gate it with (lib/attachments/entities.ts explains at
// length why there must not be one), so the page renders only the files the
// viewer could already open on their own records, and someone with no
// attachable read permission at all gets an empty table rather than a 403.
export const documentsNav: ModuleNav = {
  id: "documents",
  label: { en: "Documents", ar: "المستندات" },
  icon: FolderOpen,
  href: "/documents",
  permission: undefined,
  pages: [
    { label: { en: "All", ar: "الكل" }, href: "/documents" },
    // The one split worth a permanent link rather than a filter chip: looking
    // for a scanned bill and looking for a photo of a damaged pallet are two
    // different errands, and each is most of a session.
    {
      label: { en: "Documents", ar: "المستندات" },
      href: "/documents?kind=DOCUMENT",
    },
    { label: { en: "Photos", ar: "الصور" }, href: "/documents?kind=IMAGE" },
  ],
};
