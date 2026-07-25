import type { FilterDef } from "@/components/data-table/filter-types";
import { auditActionLabel } from "@/lib/audit-actions";

// Filter chips for the audit log. Unlike every other list, the options are
// built from the data rather than declared: the action and entity vocabularies
// grow with the app, and offering a filter that matches nothing is worse than
// not offering it. Values still land in the def, so `parseFilters` validates
// them against a real allowlist before they reach Prisma.
export function auditFilters(options: {
  actions: string[];
  actors: { id: string; label: string }[];
  entityTypes: string[];
}): FilterDef[] {
  return [
    {
      id: "action",
      type: "multi-select",
      label: { en: "Action", ar: "الإجراء" },
      options: options.actions.map((action) => ({
        value: action,
        // Prefixed with the module ("Invoice · Validate"), which is as close as
        // the flat chip list gets to §3.9's grouping.
        label: {
          en: auditActionLabel(action, "en"),
          ar: auditActionLabel(action, "ar"),
        },
      })),
    },
    {
      id: "user",
      type: "select",
      label: { en: "User", ar: "المستخدم" },
      options: options.actors.map((actor) => ({
        value: actor.id,
        label: { en: actor.label, ar: actor.label },
      })),
    },
    {
      id: "result",
      type: "select",
      label: { en: "Result", ar: "النتيجة" },
      options: [
        { value: "OK", label: { en: "Succeeded", ar: "نجح" } },
        { value: "FORBIDDEN", label: { en: "Denied", ar: "مرفوض" } },
        { value: "ERROR", label: { en: "Failed", ar: "فشل" } },
      ],
    },
    {
      id: "entity",
      type: "select",
      label: { en: "Record type", ar: "نوع السجل" },
      options: options.entityTypes.map((type) => ({
        value: type,
        label: { en: type, ar: type },
      })),
    },
    {
      id: "at",
      type: "date-range",
      label: { en: "Date", ar: "التاريخ" },
    },
  ];
}
