import type { EnumOption } from "@/lib/import/coerce";
import { MEASURE_CURRENCY } from "@/lib/measure";
import {
  boolField,
  countryField,
  enumField,
  numberField,
  textField,
  type ImportField,
  type ImportResource,
} from "@/lib/import/fields";
import { CURRENCY_CODES } from "@/lib/currencies";

// ---------------------------------------------------------------------------
// Products, as a spreadsheet (spec §3.1).
//
// Every scalar on ProductInput is here, plus four columns that are NOT product
// columns and are handled by the plan:
//
//   manufacturerName   a name, resolved to an id (or created) — §7
//   categoryNames      a name list, same
//   quantity           an INITIAL stock movement into the chosen warehouse (D56)
//   unitCost           what that opening quantity cost (D60)
//
// The alias lists are the whole reason a migrating shop's own file works, and
// they are not guesses: they are what the columns are actually called in the
// files people keep. Adding to them is cheap and always worth it.
// ---------------------------------------------------------------------------

const option = (
  value: string,
  en: string,
  ar: string,
  aliases: string[] = [],
): EnumOption => ({ value, label: { en, ar }, aliases });

// The labels match lib/i18n/dictionaries so a header copied off the screen
// matches, with the spellings people actually type added alongside.
const UNITS: EnumOption[] = [
  option("PIECE", "Piece", "قطعة", ["pc", "pcs", "each", "ea", "unit", "حبة", "وحدة", "عدد"]),
  option("SET", "Set", "طقم", ["kit", "طاقم", "مجموعة"]),
  option("KG", "Kg", "كغم", ["kg", "kilo", "kilogram", "كغ", "كيلو", "كيلوغرام"]),
  option("BTL", "Bottle", "عبوة", ["btl", "bottle", "قارورة", "زجاجة"]),
];

const NATURES: EnumOption[] = [
  option("OIL", "Oil", "زيت", ["زيوت", "lubricant"]),
  option("GAS", "Gas", "غاز", ["غازات"]),
  option("RAW_MATERIAL", "Raw material", "مادة أولية", ["raw", "خام", "مواد أولية"]),
  option("MANUFACTURED", "Manufactured", "منتجات مصنعة", ["مصنع", "manufactured goods"]),
];

const LENGTHS: EnumOption[] = [
  option("MM", "mm", "مم", ["millimetre", "millimeter", "ملم"]),
  option("CM", "cm", "سم", ["centimetre", "centimeter"]),
  option("M", "m", "م", ["metre", "meter", "متر"]),
  option("FOOT", "ft", "قدم", ["foot", "feet"]),
  option("INCH", "in", "إنش", ["inch", "inches", "بوصة", '"']),
];

const VOLUMES: EnumOption[] = [
  option("MM3", "mm³", "مم³", ["mm3"]),
  option("CM3", "cm³", "سم³", ["cm3", "cc"]),
  option("M3", "m³", "م³", ["m3"]),
  option("L", "L", "لتر", ["litre", "liter", "ltr"]),
];

const WEIGHTS: EnumOption[] = [
  option("GRAM", "g", "غ", ["gram", "gramme", "غرام", "جرام"]),
  option("KG", "kg", "كغم", ["kilogram", "kilo", "كغ", "كيلو"]),
  option("TON", "t", "طن", ["ton", "tonne"]),
];

const AREAS: EnumOption[] = [
  option("MM2", "mm²", "مم²", ["mm2"]),
  option("CM2", "cm²", "سم²", ["cm2"]),
  option("M2", "m²", "م²", ["m2", "sqm"]),
];

const POSITIONS: EnumOption[] = [
  option("FRONT", "Front", "أمامي", ["f", "fr", "امامي", "قدام"]),
  option("REAR", "Rear", "خلفي", ["back", "r", "rr", "ورا"]),
];

const SIDES: EnumOption[] = [
  option("RIGHT", "Right", "يمين", ["r", "rh", "يمنى"]),
  option("LEFT", "Left", "يسار", ["l", "lh", "شمال", "يسرى"]),
];

const BOXES: EnumOption[] = Array.from({ length: 26 }, (_, i) => {
  const letter = String.fromCharCode(65 + i);
  return option(letter, letter, letter);
});

const CURRENCIES_OPT: EnumOption[] = CURRENCY_CODES.map((code) =>
  option(code, code, code),
);

export const productImportFields: ImportField[] = [
  // --- identity -----------------------------------------------------------
  textField({
    key: "ref",
    header: { en: "Code", ar: "الرمز" },
    help: {
      en: "Your own product code. Leave blank and one will be generated (P0001, P0002…).",
      ar: "رمز الصنف لديك. اتركه فارغًا ليُولَّد تلقائيًا (P0001، P0002…).",
    },
    example: "P0001",
    aliases: ["ref", "reference", "code", "sku", "item code", "product code", "كود", "المرجع", "رقم الصنف"],
  }),
  textField({
    key: "label",
    header: { en: "Name (Arabic)", ar: "الاسم" },
    help: {
      en: "The product's primary name. Required unless an English name is given.",
      ar: "اسم الصنف الأساسي. مطلوب ما لم يُذكر اسم بالإنجليزية.",
    },
    example: "فلتر زيت",
    // Not `required`: a row may be named in English only (the schema then uses
    // that name for both). A row with neither still fails, per row, as REQUIRED.
    aliases: ["name", "label", "description", "item", "product", "الوصف", "اسم الصنف", "الصنف", "البيان"],
  }),
  textField({
    key: "labelEn",
    header: { en: "Name (English)", ar: "الاسم (إنجليزي)" },
    help: {
      en: "Optional if the Arabic name is given; otherwise used as the name.",
      ar: "اختياري إذا ذُكر الاسم العربي، وإلا يُستخدم اسمًا للصنف.",
    },
    example: "Oil filter",
    aliases: ["name en", "english name", "label en", "الاسم بالانجليزي"],
  }),
  textField({
    key: "description",
    header: { en: "Description", ar: "الوصف التفصيلي" },
    help: { en: "Longer description.", ar: "وصف مطوّل." },
    aliases: ["details", "long description", "التفاصيل"],
  }),

  // --- the numbers a part is known by outside this system ------------------
  textField({
    key: "alternativeNumber",
    header: { en: "Alternative number", ar: "الرقم البديل" },
    help: {
      en: "The number this part is usually looked up by. The most-used key in the catalogue.",
      ar: "الرقم الذي يُبحث به عن القطعة عادةً. أكثر مفتاح استخدامًا في الفهرس.",
    },
    example: "4711130266",
    aliases: ["part no", "part number", "part#", "pn", "alt no", "alternative", "رقم القطعة", "الرقم", "البديل"],
  }),
  textField({
    key: "oemNumber",
    header: { en: "OEM number", ar: "رقم الشركة" },
    help: { en: "The manufacturer's original number.", ar: "الرقم الأصلي من الشركة الصانعة." },
    example: "90915-YZZE1",
    aliases: ["oem", "oem no", "original number", "genuine number", "الرقم الأصلي", "رقم اصلي"],
  }),
  textField({
    key: "barcode",
    header: { en: "Barcode", ar: "الباركود" },
    help: {
      en: "Must be unique. A row repeating an existing barcode is reported, not imported.",
      ar: "يجب أن يكون فريدًا. الصف الذي يكرّر باركودًا موجودًا يُبلَّغ عنه ولا يُستورد.",
    },
    aliases: ["ean", "upc", "gtin", "الرمز الشريطي"],
  }),

  // --- classification ------------------------------------------------------
  textField({
    key: "manufacturerName",
    header: { en: "Manufacturer", ar: "الشركة" },
    help: {
      en: "Brand name. Names not already known are listed before import, and you can point them at an existing brand instead.",
      ar: "اسم الماركة. الأسماء غير المعروفة تُعرض قبل الاستيراد، ويمكنك ربطها بماركة موجودة.",
    },
    example: "Bosch",
    aliases: ["brand", "make", "maker", "supplier brand", "الصانع", "الماركة", "المصنع", "الشركة الصانعة"],
  }),
  textField({
    key: "categoryNames",
    header: { en: "Categories", ar: "الفئات" },
    help: {
      en: "One or more categories, separated by commas. Unknown ones are created.",
      ar: "فئة واحدة أو أكثر مفصولة بفواصل. الفئات غير الموجودة تُنشأ.",
    },
    example: "فلاتر, محرك",
    aliases: ["category", "group", "family", "الفئة", "التصنيف", "المجموعة"],
  }),
  enumField({
    key: "nature",
    header: { en: "Nature", ar: "طبيعة الصنف" },
    help: { en: "Oil, Gas, Raw material or Manufactured.", ar: "زيت، غاز، مادة أولية أو منتجات مصنعة." },
    options: NATURES,
    aliases: ["type", "kind", "النوع", "الطبيعة"],
  }),
  countryField({
    key: "country",
    header: { en: "Country of origin", ar: "بلد المنشأ" },
    help: {
      en: "Country name or two-letter code. 'Libya', 'ليبيا' and 'LY' all work.",
      ar: "اسم البلد أو رمزه من حرفين. تُقبل «ليبيا» و«Libya» و«LY».",
    },
    example: "Germany",
    aliases: ["country", "origin", "made in", "المنشأ", "البلد", "بلد الصنع"],
  }),

  // --- pricing -------------------------------------------------------------
  enumField({
    key: "currency",
    header: { en: "Currency", ar: "العملة" },
    help: {
      en: `The currency the sell and retail prices are in. Defaults to the main currency, ${MEASURE_CURRENCY}.`,
      ar: `عملة سعري الجملة والقطعة. الافتراضي العملة الرئيسية ${MEASURE_CURRENCY}.`,
    },
    example: MEASURE_CURRENCY,
    options: CURRENCIES_OPT,
    aliases: ["curr", "ccy", "العمله"],
  }),
  numberField({
    key: "sellPrice",
    header: { en: "Wholesale price", ar: "سعر الجملة" },
    help: { en: "The bulk price, in the currency above.", ar: "سعر الجملة بالعملة أعلاه." },
    example: "45.00",
    money: true,
    aliases: ["sell price", "wholesale", "bulk price", "price", "سعر البيع", "الجملة", "سعر"],
  }),
  numberField({
    key: "retailPrice",
    header: { en: "Retail price", ar: "سعر القطعة" },
    help: { en: "The per-piece price, in the currency above.", ar: "سعر القطعة الواحدة بالعملة أعلاه." },
    example: "55.00",
    money: true,
    aliases: ["retail", "unit price", "piece price", "سعر التجزئة", "سعر المفرق", "القطعة"],
  }),
  numberField({
    key: "costPriceMain",
    // The currency is in the heading: a sheet from when costs were typed in
    // dinars must not match this column without a look.
    header: { en: `Cost price (${MEASURE_CURRENCY})`, ar: `سعر التكلفة (${MEASURE_CURRENCY})` },
    help: {
      en: `What the product costs you, in ${MEASURE_CURRENCY}. Recalculated on every goods receipt afterwards.`,
      ar: `تكلفة الصنف بعملة ${MEASURE_CURRENCY}. يُعاد حسابها مع كل استلام بضاعة لاحقًا.`,
    },
    example: "32.00",
    money: true,
    aliases: ["cost", "cost price", "buy price", "purchase price", "التكلفة", "سعر الشراء", "الكلفة"],
  }),
  numberField({
    key: "bulkMarginPct",
    header: { en: "Bulk margin %", ar: "هامش الجملة %" },
    help: {
      en: "Markup OVER cost, as a percentage. Leave blank to use the app default.",
      ar: "نسبة الربح فوق التكلفة. اتركه فارغًا لاستخدام الافتراضي.",
    },
    aliases: ["margin", "bulk margin", "هامش الربح", "الهامش"],
  }),
  numberField({
    key: "retailMarginPct",
    header: { en: "Retail margin %", ar: "هامش التجزئة %" },
    help: { en: "Markup OVER cost for the retail price.", ar: "نسبة الربح فوق التكلفة لسعر القطعة." },
    aliases: ["retail margin", "هامش المفرق"],
  }),
  numberField({
    key: "taxRate",
    header: { en: "Tax rate %", ar: "نسبة الضريبة %" },
    help: { en: "VAT percentage.", ar: "نسبة ضريبة القيمة المضافة." },
    aliases: ["vat", "tax", "الضريبة"],
  }),
  boolField({
    key: "priceLocked",
    header: { en: "Price set by hand", ar: "سعر ثابت يدويًا" },
    help: {
      en: "Yes means reprice actions skip this product. Its price is set by the market, not by cost.",
      ar: "«نعم» تعني أن إجراءات إعادة التسعير تتخطى هذا الصنف؛ سعره يحدده السوق لا التكلفة.",
    },
    aliases: ["locked", "fixed price", "سعر مقفل"],
  }),

  // --- trading flags -------------------------------------------------------
  boolField({
    key: "forSale",
    header: { en: "For sale", ar: "للبيع" },
    help: { en: "Yes / No. Defaults to Yes when the column is absent.", ar: "نعم / لا. الافتراضي «نعم» عند غياب العمود." },
    aliases: ["sellable", "sale", "يباع"],
  }),
  boolField({
    key: "forPurchase",
    header: { en: "For purchase", ar: "للشراء" },
    help: { en: "Yes / No. Defaults to No when the column is absent.", ar: "نعم / لا. الافتراضي «لا» عند غياب العمود." },
    aliases: ["purchasable", "buy", "يشترى"],
  }),

  // --- unit & thresholds ---------------------------------------------------
  enumField({
    key: "unit",
    header: { en: "Unit", ar: "الوحدة" },
    help: { en: "How the product is counted. Defaults to Piece.", ar: "وحدة العد. الافتراضي: قطعة." },
    example: "Piece",
    options: UNITS,
    aliases: ["uom", "unit of measure", "measure", "وحدة القياس", "الوحده"],
  }),
  numberField({
    key: "minStock",
    header: { en: "Minimum stock", ar: "الحد الأدنى" },
    help: {
      en: "The reorder threshold. Drives the reorder report.",
      ar: "حد إعادة الطلب. يُغذّي تقرير إعادة الطلب.",
    },
    aliases: ["min", "min stock", "reorder level", "الحد الادنى", "حد الطلب"],
  }),
  numberField({
    key: "maxStock",
    header: { en: "Maximum stock", ar: "الحد الأقصى" },
    help: { en: "The upper stocking level.", ar: "الحد الأعلى للتخزين." },
    aliases: ["max", "max stock", "الحد الاقصى"],
  }),

  // --- opening stock (D56-D60) ---------------------------------------------
  numberField({
    key: "quantity",
    header: { en: "Opening quantity", ar: "الكمية الافتتاحية" },
    help: {
      en: "How many you have right now. Recorded as an opening stock movement into the warehouse you pick before importing.",
      ar: "الكمية المتوفرة حاليًا. تُسجَّل كحركة رصيد افتتاحي في المستودع الذي تختاره قبل الاستيراد.",
    },
    example: "12",
    permission: "stock:adjust",
    aliases: ["qty", "quantity", "stock", "on hand", "balance", "الكمية", "الرصيد", "المتوفر", "الموجود"],
  }),
  numberField({
    key: "unitCost",
    header: { en: `Opening unit cost (${MEASURE_CURRENCY})`, ar: `تكلفة الوحدة الافتتاحية (${MEASURE_CURRENCY})` },
    help: {
      en: `What the opening quantity cost per unit, in ${MEASURE_CURRENCY}.`,
      ar: `تكلفة الوحدة للكمية الافتتاحية بعملة ${MEASURE_CURRENCY}.`,
    },
    money: true,
    permission: "stock:adjust",
    aliases: ["opening cost", "unit cost", "تكلفة الوحدة"],
  }),

  // --- measurements --------------------------------------------------------
  numberField({
    key: "size",
    header: { en: "Size", ar: "المقاس" },
    help: { en: "A number. Its unit goes in the next column.", ar: "رقم. وحدته في العمود التالي." },
    aliases: ["length", "dimension", "الطول", "الحجم"],
  }),
  enumField({
    key: "sizeUnit",
    header: { en: "Size unit", ar: "وحدة المقاس" },
    help: { en: "mm, cm, m, ft or in.", ar: "مم، سم، م، قدم أو إنش." },
    options: LENGTHS,
    aliases: ["length unit", "وحدة الطول"],
  }),
  numberField({
    key: "volume",
    header: { en: "Volume", ar: "الحجم" },
    help: { en: "A number. Its unit goes in the next column.", ar: "رقم. وحدته في العمود التالي." },
    aliases: ["capacity", "السعة"],
  }),
  enumField({
    key: "volumeUnit",
    header: { en: "Volume unit", ar: "وحدة الحجم" },
    help: { en: "mm³, cm³, m³ or L.", ar: "مم³، سم³، م³ أو لتر." },
    options: VOLUMES,
    aliases: [],
  }),
  numberField({
    key: "weight",
    header: { en: "Weight", ar: "الوزن" },
    help: { en: "A number. Its unit goes in the next column.", ar: "رقم. وحدته في العمود التالي." },
    aliases: ["mass"],
  }),
  enumField({
    key: "weightUnit",
    header: { en: "Weight unit", ar: "وحدة الوزن" },
    help: { en: "g, kg or t.", ar: "غ، كغم أو طن." },
    options: WEIGHTS,
    aliases: [],
  }),
  numberField({
    key: "area",
    header: { en: "Area", ar: "المساحة" },
    help: { en: "A number. Its unit goes in the next column.", ar: "رقم. وحدته في العمود التالي." },
    aliases: [],
  }),
  enumField({
    key: "areaUnit",
    header: { en: "Area unit", ar: "وحدة المساحة" },
    help: { en: "mm², cm² or m².", ar: "مم²، سم² أو م²." },
    options: AREAS,
    aliases: [],
  }),

  // --- automotive ----------------------------------------------------------
  textField({
    key: "carName",
    header: { en: "Car name", ar: "اسم السيارة" },
    help: { en: "The vehicle this part fits.", ar: "السيارة التي تناسبها القطعة." },
    example: "Toyota Corolla",
    aliases: ["car", "vehicle", "model", "application", "fits", "السيارة", "الموديل", "المركبة"],
  }),
  enumField({
    key: "position",
    header: { en: "Front / Rear", ar: "أمامي / خلفي" },
    help: { en: "Where on the vehicle it mounts.", ar: "موضع التركيب على المركبة." },
    options: POSITIONS,
    aliases: ["position", "الموضع"],
  }),
  enumField({
    key: "side",
    header: { en: "Right / Left", ar: "يمين / يسار" },
    help: { en: "Which side it mounts on.", ar: "الجهة التي تُركّب عليها." },
    options: SIDES,
    aliases: ["side", "hand", "الجهة"],
  }),
  enumField({
    key: "boxType",
    header: { en: "Box", ar: "الصندوق" },
    help: { en: "The storage box, A to Z.", ar: "صندوق التخزين، من A إلى Z." },
    options: BOXES,
    aliases: ["box", "bin", "shelf", "location", "الرف", "الموقع"],
  }),

  // --- notes ---------------------------------------------------------------
  textField({
    key: "notePublic",
    header: { en: "Public note", ar: "ملاحظة عامة" },
    help: { en: "Visible on documents.", ar: "تظهر على المستندات." },
    aliases: ["note", "notes", "remarks", "ملاحظات", "ملاحظة"],
  }),
  textField({
    key: "notePrivate",
    header: { en: "Private note", ar: "ملاحظة خاصة" },
    help: { en: "Internal only.", ar: "داخلية فقط." },
    aliases: ["internal note", "ملاحظة داخلية"],
  }),
];

export const productImportResource: ImportResource = {
  key: "products",
  permission: "products:create",
  title: { en: "Products", ar: "المنتجات" },
  fields: productImportFields,
};
