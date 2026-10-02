import { notFound } from "next/navigation";
import { Page, PageHeader } from "@/components/layout/page";
import { Banner } from "@/components/ui/banner";
import { guardPage } from "@/lib/rbac/guard";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { errorText } from "@/lib/import/errors";
import { planImport } from "@/lib/import/plan";
import { findImportable } from "@/lib/import/registry";
import {
  decodeMapping,
  fieldsFor,
  ImportFileError,
  MAX_ROWS,
  openImport,
  proposeMapping,
  samplesOf,
  type ImportSession,
} from "@/lib/import/session";
import { summarize } from "@/lib/import/summary";
import { readWorkbook } from "@/lib/import/parse";
import { Steps, type StepKey } from "@/components/import/steps";
import { UploadStep } from "@/components/import/upload-step";
import { SheetStep } from "@/components/import/sheet-step";
import { MappingStep } from "@/components/import/mapping-step";
import { ReviewStep } from "@/components/import/review-step";
import { DoneStep } from "@/components/import/done-step";
import { getCategoryOptions, getManufacturerOptions } from "@/modules/products/queries";
import { getWarehouseOptions } from "@/modules/warehouses/queries";

// ---------------------------------------------------------------------------
// The import wizard (§11). Four steps on ONE route, driven by `?step=`.
//
// One route and not four, because every step is a different view of the same
// three facts — which file, which rows, which columns — and those live in the
// URL. That is what makes the browser's back button work, a refresh lose
// nothing, and a link to the review screen re-derive the same review (D48).
//
// The resource is fixed here rather than being a segment. `/products/import`
// is the URL a person types and a menu links to; the ENGINE is generic (the
// registry, the actions, every component in components/import), so third
// parties (§12) is this file again with one import changed.
// ---------------------------------------------------------------------------

const RESOURCE_KEY = "products";

type SearchParams = Record<string, string | string[] | undefined>;

export default async function ImportProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await guardPage("data:import", "products:create");

  const resource = await findImportable(RESOURCE_KEY);
  if (!resource) notFound();

  const params = await searchParams;
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.productsImport;

  const step = stepOf(params);
  const token = one(params, "file");
  const fileName = one(params, "name") ?? "";

  // No file yet — or a link that lost it — is the upload screen, whatever the
  // `step` says. A wizard step with nothing to work on is a dead end, and the
  // way out of one is the screen that takes a file.
  if (!token || step === "upload") {
    return (
      <Shell step="upload" title={t.title} subtitle={t.subtitle} labels={t.steps}>
        <UploadStep resource={RESOURCE_KEY} maxRows={MAX_ROWS} />
      </Shell>
    );
  }

  if (step === "done") {
    const counts = {
      created: count(params, "created"),
      failed: count(params, "failed"),
      skipped: count(params, "skipped"),
      brands: count(params, "brands"),
      categories: count(params, "categories"),
      stock: count(params, "stock"),
    };
    return (
      <Shell step="done" title={t.title} labels={t.steps}>
        <DoneStep
          counts={counts}
          productsHref="/products"
          againHref="/products/import"
          errorsHref={errorsHref(params)}
          dict={dict}
        />
      </Shell>
    );
  }

  // Everything below reads the file. `header` is one-based in the URL, because
  // that is what the box on screen 2 shows and what Excel calls the row; the
  // parser counts from zero, and this is the one place the two meet.
  const headerParam = count(params, "header");
  let session: ImportSession;
  try {
    session = await openImport({
      resource,
      token,
      fileName,
      sheet: index(params, "sheet"),
      headerRow: headerParam > 0 ? headerParam - 1 : undefined,
    });
  } catch (error) {
    if (!(error instanceof ImportFileError)) throw error;
    return (
      <Shell step="upload" title={t.title} subtitle={t.subtitle} labels={t.steps}>
        <Banner tone="danger">
          {t.failures[error.code].replace("{rows}", MAX_ROWS.toLocaleString())}
        </Banner>
        <UploadStep resource={RESOURCE_KEY} maxRows={MAX_ROWS} />
      </Shell>
    );
  }

  const carried: Record<string, string> = { file: token, name: fileName };
  if (params.sheet !== undefined) carried.sheet = String(one(params, "sheet"));
  if (params.header !== undefined) carried.header = String(one(params, "header"));

  if (step === "sheet") {
    // Screen 2 previews the chosen sheet's rows, header row included — which
    // the session deliberately does not carry, since every other step wants
    // only the data below it.
    const sheets = await readSheets(session);
    return (
      <Shell
        step="sheet"
        title={t.title}
        labels={t.steps}
        skippedSheet={session.unambiguous}
      >
        <SheetStep
          session={session}
          sheetRows={sheets[session.sheetIndex]?.rows ?? []}
          dict={dict}
        />
      </Shell>
    );
  }

  const fields = await fieldsFor(resource);

  if (step === "map") {
    const proposals = proposeMapping(session.headers, fields);
    return (
      <Shell
        step="map"
        title={t.title}
        subtitle={t.map.heading}
        labels={t.steps}
        skippedSheet={session.unambiguous}
      >
        <MappingStep
          href="/products/import"
          query={carried}
          fields={fields.map((field) => ({
            key: field.key,
            label: field.header[locale],
            required: field.required,
          }))}
          columns={proposals.map((match) => ({
            index: match.column,
            header: match.header,
            samples: samplesOf(session.rows, match.column),
            fieldKey: match.fieldKey,
            confidence: match.confidence,
          }))}
        />
      </Shell>
    );
  }

  // --- review ---------------------------------------------------------------

  const map = one(params, "map") ?? "";
  const allowed = new Set(fields.map((field) => field.key));
  const mapping = decodeMapping(map, session.headers.length, allowed);

  const plan = await planImport({
    resource,
    headers: session.headers,
    rows: session.rows,
    mapping,
  });

  const summary = summarize(
    plan,
    errorText(resource.fields, locale, t.errors, t.errors.UNKNOWN),
  );

  const [manufacturers, categories, warehouses] = await Promise.all([
    summary.newManufacturers.length ? getManufacturerOptions() : [],
    summary.newCategories.length ? getCategoryOptions() : [],
    // Only when the file actually carries quantities: `listWarehouseOptions`
    // enforces `warehouses:read`, and a catalogue-only import must not need it.
    summary.needsWarehouse ? getWarehouseOptions() : [],
  ]);

  return (
    <Shell
      step="review"
      title={t.title}
      subtitle={t.review.heading}
      labels={t.steps}
      skippedSheet={session.unambiguous}
    >
      <ReviewStep
        request={{
          resource: RESOURCE_KEY,
          file: token,
          name: fileName,
          sheet: index(params, "sheet"),
          // One-based, matching the URL. `derivePlan` is where it becomes an
          // index, and it is the only place that conversion happens.
          header: headerParam > 0 ? headerParam : undefined,
          map,
        }}
        initial={summary}
        manufacturers={manufacturers}
        categories={categories.map((category) => ({
          id: category.id,
          name: category.name,
        }))}
        warehouses={warehouses.map((warehouse) => ({
          id: warehouse.id,
          name: warehouse.name,
        }))}
        errorsHref={errorsHref(params)}
      />
    </Shell>
  );
}

function Shell({
  step,
  title,
  subtitle,
  labels,
  skippedSheet,
  children,
}: {
  step: StepKey;
  title: string;
  subtitle?: string;
  labels: Record<StepKey, string>;
  skippedSheet?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Page>
      <PageHeader title={title} subtitle={subtitle} />
      <Steps current={step} labels={labels} skippedSheet={skippedSheet} />
      {children}
    </Page>
  );
}

/**
 * Re-read the workbook for the one screen that needs the rows ABOVE the header.
 *
 * A second parse of the same file, and cheap enough not to matter: it happens
 * only on screen 2, which most files never see (§11.2). The alternative is
 * carrying every sheet's full rows through a session type that four other
 * screens would then have to ignore.
 */
async function readSheets(session: ImportSession) {
  const { readFile } = await import("node:fs/promises");
  const { absolute } = await import("@/lib/storage");
  const bytes = new Uint8Array(await readFile(absolute(session.token)));
  return readWorkbook(bytes, session.fileName);
}

function stepOf(params: SearchParams): StepKey {
  const raw = one(params, "step");
  const steps: StepKey[] = ["upload", "sheet", "map", "review", "done"];
  return steps.includes(raw as StepKey) ? (raw as StepKey) : "upload";
}

function one(params: SearchParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

function count(params: SearchParams, key: string): number {
  const value = Number(one(params, key));
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function index(params: SearchParams, key: string): number | undefined {
  const raw = one(params, key);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** The problem-rows download, built from exactly what this page was given. */
function errorsHref(params: SearchParams): string {
  const query = new URLSearchParams();
  for (const key of ["file", "name", "sheet", "header", "map"]) {
    const value = one(params, key);
    if (value !== undefined) query.set(key, value);
  }
  return `/api/import/${RESOURCE_KEY}/errors?${query.toString()}`;
}
