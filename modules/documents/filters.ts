import type { FilterDef } from "@/components/data-table/filter-types";
import { modules } from "@/lib/navigation";
import {
  ATTACHMENT_MODULES,
  attachableOf,
  type AttachableType,
} from "@/lib/attachments/entities";

// Filter chips for the Documents list.
//
// The options are built from what THIS VIEWER can see, not from the full
// catalog. That is not cosmetic: `parseFilters` validates the URL against these
// defs, so a filter value that is not offered here is dropped before it reaches
// the service — a second line behind the type narrowing in service.ts, and the
// reason a hand-typed `?type=Employee` cannot even be echoed back as a selected
// chip to someone without payroll access.
//
// Offering a chip that can never match is its own bug (see the audit log's
// filters, which build their vocabulary from the data for the same reason), so
// a module with no visible types is left out entirely rather than rendered and
// always empty.

/** Module labels come from the nav registry — one set of names, not two. */
const MODULE_LABELS = new Map(modules.map((m) => [m.id, m.label]));

export function documentFilters(options: {
  /** The entity types this viewer may read — see `visibleAttachableTypes`. */
  types: AttachableType[];
  uploaders: { id: string; label: string }[];
}): FilterDef[] {
  const visibleModules = new Set(
    options.types.map((type) => attachableOf(type).module),
  );

  const defs: FilterDef[] = [
    {
      id: "module",
      type: "multi-select",
      label: { en: "Module", ar: "الوحدة" },
      options: ATTACHMENT_MODULES.filter((id) => visibleModules.has(id)).map(
        (id) => ({
          value: id,
          // Every id in ATTACHMENT_MODULES is a registered module, so the
          // lookup cannot miss; the fallback keeps the type honest rather than
          // describing a case that can happen.
          label: MODULE_LABELS.get(id) ?? { en: id, ar: id },
        }),
      ),
    },
    {
      id: "type",
      type: "multi-select",
      label: { en: "Record type", ar: "نوع السجل" },
      options: options.types.map((type) => ({
        value: type,
        label: attachableOf(type).typeLabel,
      })),
    },
    {
      // The one split that is a property of the FILE rather than of what it is
      // attached to: a photo of a damaged pallet and a supplier's PDF are found
      // in different frames of mind.
      id: "kind",
      type: "select",
      label: { en: "Kind", ar: "النوع" },
      options: [
        { value: "DOCUMENT", label: { en: "Document", ar: "مستند" } },
        { value: "IMAGE", label: { en: "Photo", ar: "صورة" } },
      ],
    },
    {
      id: "uploader",
      type: "select",
      label: { en: "Uploaded by", ar: "رفعه" },
      options: options.uploaders.map((user) => ({
        value: user.id,
        label: { en: user.label, ar: user.label },
      })),
    },
    {
      id: "at",
      type: "date-range",
      label: { en: "Uploaded", ar: "تاريخ الرفع" },
    },
  ];

  return defs;
}
