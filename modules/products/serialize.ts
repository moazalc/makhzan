import { decimalToString } from "@/lib/format";
import type { ProductDetail } from "./service";

// Flattens a persisted product (with Decimal fields and relations) into a plain,
// serializable shape the client form can consume as default values. Decimals
// become strings; enums/nullable text become "" so inputs are controlled-safe.
export type ProductFormValues = {
  id: string;
  ref: string;
  label: string;
  labelEn: string;
  description: string;
  alternativeNumber: string;
  oemNumber: string;
  barcode: string;
  forSale: boolean;
  forPurchase: boolean;
  nature: string;
  manufacturerId: string;
  country: string;
  currency: string;
  sellPrice: string;
  retailPrice: string;
  costPriceBase: string;
  costPriceUsd: string;
  bulkMarginPct: string;
  retailMarginPct: string;
  priceLocked: boolean;
  taxRate: string;
  unit: string;
  minStock: string;
  maxStock: string;
  size: string;
  sizeUnit: string;
  volume: string;
  volumeUnit: string;
  weight: string;
  weightUnit: string;
  area: string;
  areaUnit: string;
  carName: string;
  position: string;
  side: string;
  boxType: string;
  notePublic: string;
  notePrivate: string;
  categoryIds: string[];
};

export function serializeProductForForm(p: ProductDetail): ProductFormValues {
  return {
    id: p.id,
    ref: p.ref,
    label: p.label,
    labelEn: p.labelEn ?? "",
    description: p.description ?? "",
    alternativeNumber: p.alternativeNumber ?? "",
    oemNumber: p.oemNumber ?? "",
    barcode: p.barcode ?? "",
    forSale: p.forSale,
    forPurchase: p.forPurchase,
    nature: p.nature ?? "",
    manufacturerId: p.manufacturerId ?? "",
    country: p.country ?? "",
    currency: p.currency,
    sellPrice: decimalToString(p.sellPrice),
    retailPrice: decimalToString(p.retailPrice),
    costPriceBase: decimalToString(p.costPriceBase),
    costPriceUsd: decimalToString(p.costPriceUsd),
    bulkMarginPct: decimalToString(p.bulkMarginPct),
    retailMarginPct: decimalToString(p.retailMarginPct),
    priceLocked: p.priceLocked,
    taxRate: decimalToString(p.taxRate),
    unit: p.unit,
    minStock: decimalToString(p.minStock),
    maxStock: decimalToString(p.maxStock),
    size: decimalToString(p.size),
    sizeUnit: p.sizeUnit ?? "",
    volume: decimalToString(p.volume),
    volumeUnit: p.volumeUnit ?? "",
    weight: decimalToString(p.weight),
    weightUnit: p.weightUnit ?? "",
    area: decimalToString(p.area),
    areaUnit: p.areaUnit ?? "",
    carName: p.carName ?? "",
    position: p.position ?? "",
    side: p.side ?? "",
    boxType: p.boxType ?? "",
    notePublic: p.notePublic ?? "",
    notePrivate: p.notePrivate ?? "",
    categoryIds: p.categories.map((c) => c.categoryId),
  };
}
