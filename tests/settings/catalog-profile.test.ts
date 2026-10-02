import { beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb } from "../helpers/db";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { catalogProfile } from "@/lib/preferences";
import {
  applyCatalogProfile,
  showsVehicleFields,
  withCatalogFields,
  withCatalogHeaders,
} from "@/lib/catalog-profile";
import { productColumns } from "@/modules/products/columns";
import { productImportFields } from "@/modules/products/import";
import { productTemplateColumns } from "@/modules/products/export-columns";
import { findImportable } from "@/lib/import/registry";
import { matchColumns } from "@/lib/import/match";
import { matchable } from "@/lib/import/fields";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";

// ---------------------------------------------------------------------------
// The catalogue profile (lib/catalog-profile.ts).
//
// The behaviour that matters most is the first: an install that never touched
// the setting — every car-parts install that existed before it — reads the
// dictionary exactly as written. GENERAL relabels the car wording and nothing
// else.
// ---------------------------------------------------------------------------

describe("catalogue profile", () => {
  beforeEach(async () => {
    await resetDb();
  });

  it("defaults to AUTOMOTIVE, with or without a settings row", async () => {
    expect(await catalogProfile()).toBe("AUTOMOTIVE");
    await prisma.appSettings.create({ data: { id: "app" } });
    expect(await catalogProfile()).toBe("AUTOMOTIVE");
  });

  it("leaves the car-parts dictionary untouched under AUTOMOTIVE", async () => {
    await prisma.appSettings.create({ data: { id: "app" } });
    expect(await getDictionary("en")).toBe(en);
    expect(await getDictionary("ar")).toBe(ar);
  });

  it("relabels the car fields under GENERAL, in both languages", async () => {
    await prisma.appSettings.create({ data: { id: "app", catalogProfile: "GENERAL" } });
    const dict = await getDictionary("en");
    expect(dict.products.fields.carName).toBe("Compatible with");
    expect(dict.products.fields.oemNumber).toBe("Part / model no. (MPN)");
    expect(dict.products.columns.carName).toBe("Fits");
    expect(dict.purchases.invoiceDetail.cols.car).toBe("Fits");
    expect(dict.products.sections.vehicle).toBe("Compatibility & storage");
    // Everything else is the dictionary as written.
    expect(dict.products.fields.barcode).toBe(en.products.fields.barcode);
    expect(dict.common).toBe(en.common);

    expect((await getDictionary("ar")).products.fields.carName).toBe("متوافق مع");
  });

  it("leaves no car wording on screen under GENERAL", () => {
    // Settings explains both profiles by name, so it is allowed to say "car".
    const allowed = /^settings\.preferences\.|^common\.originalCurrency$/;
    const carWords = /OEM|\bcars?\b|vehicle|سيار|الأصلي/i;
    const leaks: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value === "string") {
        if (carWords.test(value) && !allowed.test(path)) leaks.push(`${path} = ${value}`);
      } else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
      }
    };
    walk(applyCatalogProfile(en, "en", "GENERAL"), "");
    walk(applyCatalogProfile(ar, "ar", "GENERAL"), "");
    // Position / side / nature labels stay in the dictionary for the AUTOMOTIVE
    // screens; under GENERAL those fields are not rendered at all.
    expect(leaks.filter((l) => !/\.(position|side|nature)\b/.test(l))).toEqual([]);
  });

  it("does not mutate the shared dictionaries", () => {
    applyCatalogProfile(en, "en", "GENERAL");
    expect(en.products.fields.carName).toBe("Car name");
  });

  it("hides the vehicle-only fields only under GENERAL", () => {
    expect(showsVehicleFields("AUTOMOTIVE")).toBe(true);
    expect(showsVehicleFields("GENERAL")).toBe(false);
  });

  it("relabels static DataTable headers by column id", () => {
    expect(withCatalogHeaders(productColumns, "AUTOMOTIVE")).toBe(productColumns);
    const general = withCatalogHeaders(productColumns, "GENERAL");
    const header = (id: string) => general.find((c) => c.id === id)?.header;
    expect(header("carName")).toEqual({ en: "Fits", ar: "متوافق مع" });
    expect(header("oemNumber")).toEqual({ en: "Part no.", ar: "رقم القطعة" });
    expect(header("label")).toEqual(productColumns.find((c) => c.id === "label")?.header);
  });

  it("gives a GENERAL install an import template and export with no vehicle in them", async () => {
    await prisma.appSettings.create({ data: { id: "app", catalogProfile: "GENERAL" } });
    const resource = await findImportable("products");
    const keys = resource!.fields.map((f) => f.key);
    expect(keys).not.toContain("position");
    expect(keys).not.toContain("side");
    expect(keys).not.toContain("nature");
    const carWords = /OEM|\bcars?\b|vehicle|سيار|مركبة/i;
    for (const field of resource!.fields) {
      expect(`${field.header.en} ${field.header.ar} ${field.help.en} ${field.help.ar}`).not.toMatch(carWords);
    }
    // The export is the template's columns — same wording, so it re-imports.
    const exported = productTemplateColumns("GENERAL").map((c) => c.header.en);
    expect(exported).toContain("Compatible with");
    expect(exported).not.toContain("Front / Rear");
  });

  it("matches a GENERAL sheet's columns to the right fields", () => {
    const fields = withCatalogFields(productImportFields, "GENERAL");
    // "Part no." means the alternative number to a car-parts shop; here it is the MPN.
    const matched = matchColumns(["Name", "Part no.", "Compatible with", "Alt. code"], matchable(fields));
    const keyOf = (header: string) => matched.find((m) => m.header === header)?.fieldKey;
    expect(keyOf("Part no.")).toBe("oemNumber");
    expect(keyOf("Compatible with")).toBe("carName");
    expect(keyOf("Alt. code")).toBe("alternativeNumber");
  });

  it("leaves the car-parts import untouched under AUTOMOTIVE", async () => {
    expect(withCatalogFields(productImportFields, "AUTOMOTIVE")).toBe(productImportFields);
    expect((await findImportable("products"))!.fields).toBe(productImportFields);
  });
});
