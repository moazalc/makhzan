import type { Warehouse } from "@/lib/generated/prisma/client";

// Flattens a persisted warehouse into a plain shape the client form consumes as
// default values (nullable text → "" so inputs stay controlled-safe).
export type WarehouseFormValues = {
  id: string;
  ref: string;
  name: string;
  nameEn: string;
  isDefault: boolean;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  country: string;
  note: string;
};

export function serializeWarehouseForForm(w: Warehouse): WarehouseFormValues {
  return {
    id: w.id,
    ref: w.ref,
    name: w.name,
    nameEn: w.nameEn ?? "",
    isDefault: w.isDefault,
    addressLine1: w.addressLine1 ?? "",
    addressLine2: w.addressLine2 ?? "",
    city: w.city ?? "",
    state: w.state ?? "",
    country: w.country ?? "",
    note: w.note ?? "",
  };
}
