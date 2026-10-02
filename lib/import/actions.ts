"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { put, StorageError } from "@/lib/storage";
import { commitImport } from "./commit";
import { errorText } from "./errors";
import { planImport, type Overrides } from "./plan";
import { findImportable } from "./registry";
import {
  decodeMapping,
  fieldsFor,
  ImportFileError,
  openImport,
  type ImportSession,
} from "./session";
import { summarize, type PlanSummary } from "./summary";
import type { ImportResource } from "./fields";

// ---------------------------------------------------------------------------
// The wizard's three writes: take the file, re-plan when the user changes their
// mind, and commit.
//
// Generic over the registry rather than living in modules/products, because
// there is nothing here that knows what a product is — the resource arrives as
// a key and everything else comes off its registry entry. Third parties (§12)
// adds a file to modules/ and nothing to this one.
//
// PERMISSIONS ARE NOT ENFORCED HERE. `openImport`, `planImport` and
// `commitImport` each enforce for themselves, which is the module convention
// (§10): the service is the authoritative guard, and an action that checked on
// their behalf would be a second place to keep in step.
// ---------------------------------------------------------------------------

/** Every failure a wizard step can report, as codes the UI localises. */
export type ImportErrorCode =
  | "FORBIDDEN"
  | "FILE_REQUIRED"
  | "FILE_TOO_LARGE"
  | "FILE_TYPE_NOT_ALLOWED"
  | "FILE_UNREADABLE"
  | "BAD_TOKEN"
  | "FILE_GONE"
  | "TOO_MANY_ROWS"
  | "NO_ROWS"
  | "NO_WAREHOUSE"
  | "UNKNOWN";

export type UploadState = {
  error?: ImportErrorCode;
  /** Filled for TOO_MANY_ROWS, which is only useful with the number in it. */
  detail?: string;
};

function codeFor(error: unknown): ImportErrorCode {
  if (error instanceof ForbiddenError) return "FORBIDDEN";
  if (error instanceof StorageError) return error.code;
  if (error instanceof ImportFileError) return error.code;
  return "UNKNOWN";
}

/**
 * Screen 1. Store the file, then look at it once so the wizard knows whether
 * screen 2 has anything to ask (§11.2).
 *
 * The read happens HERE and not on the next page so that a file which cannot be
 * used at all — no rows, too many rows, not really a spreadsheet — is refused on
 * the screen that has the drop area, where "try another file" is one action
 * away. Discovering it a page later would mean a dead end with a back button.
 */
export async function uploadImportAction(
  _previous: UploadState,
  formData: FormData,
): Promise<UploadState> {
  const key = String(formData.get("resource") ?? "");
  const resource = await findImportable(key);
  if (!resource) return { error: "UNKNOWN" };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "FILE_REQUIRED" };

  let session: ImportSession;
  try {
    const stored = await put("import", file);
    session = await openImport({
      resource,
      token: stored.path,
      fileName: stored.originalName,
    });
  } catch (error) {
    const code = codeFor(error);
    if (code === "UNKNOWN") throw error;
    return {
      error: code,
      detail: error instanceof ImportFileError ? error.message : undefined,
    };
  }

  // The uploaded bytes are left on disk either way: the wizard re-reads them at
  // every step (D48) and the 24-hour sweep is what removes them.
  redirect(nextStepUrl(resource, session));
}

function nextStepUrl(resource: ImportResource, session: ImportSession): string {
  const params = new URLSearchParams({
    file: session.token,
    name: session.fileName,
  });
  if (session.unambiguous) {
    params.set("step", "map");
  } else {
    params.set("step", "sheet");
    params.set("sheet", String(session.sheetIndex));
    // One-based in the URL, as it is in the box on that screen and in Excel.
    params.set("header", String(session.headerRow + 1));
  }
  return `/${resource.key}/import?${params.toString()}`;
}

// --- review -----------------------------------------------------------------

export type PlanRequest = {
  resource: string;
  file: string;
  name: string;
  /** Zero-based, as the sheet list is. */
  sheet?: number;
  /**
   * ONE-based, as it appears in the URL, in the box on screen 2, and in Excel.
   * The single conversion to the parser's zero-based index is in `derivePlan`.
   */
  header?: number;
  map: string;
  overrides?: Overrides;
};

export type PlanResult =
  | { ok: true; summary: PlanSummary }
  | { ok: false; error: ImportErrorCode };

/**
 * Re-derive the plan with the user's merge decisions folded in (D49).
 *
 * Called every time the review screen's manufacturer list changes, so the
 * counts on screen always reflect the decisions above them. It re-reads the
 * file rather than patching a cached plan, which is what stops "4 new
 * manufacturers" from surviving on screen after three of them were pointed at
 * existing records.
 */
export async function planImportAction(request: PlanRequest): Promise<PlanResult> {
  try {
    const { plan, resource } = await derivePlan(request);
    const locale = await getLocale();
    const dict = await getDictionary(locale);
    return {
      ok: true,
      summary: summarize(
        plan,
        errorText(
          resource.fields,
          locale,
          dict.productsImport.errors,
          dict.productsImport.errors.UNKNOWN,
        ),
      ),
    };
  } catch (error) {
    const code = codeFor(error);
    if (code === "UNKNOWN") throw error;
    return { ok: false, error: code };
  }
}

async function derivePlan(request: PlanRequest) {
  const resource = await findImportable(request.resource);
  if (!resource) throw new ImportFileError("BAD_TOKEN");

  const session = await openImport({
    resource,
    token: request.file,
    fileName: request.name,
    sheet: request.sheet,
    headerRow: request.header && request.header > 0 ? request.header - 1 : undefined,
  });

  const allowed = new Set((await fieldsFor(resource)).map((field) => field.key));
  const mapping = decodeMapping(request.map, session.headers.length, allowed);

  const plan = await planImport({
    resource,
    headers: session.headers,
    rows: session.rows,
    mapping,
    overrides: request.overrides,
  });

  return { plan, resource, session };
}

// --- commit -----------------------------------------------------------------

export type CommitRequest = PlanRequest & { warehouseId?: string };

export type CommitState = { error?: ImportErrorCode };

/**
 * Screen 4's button. Re-derives the plan from the file and commits it.
 *
 * It does NOT take the plan the review screen was rendered from, and that is
 * the point of D48 rather than a missed optimisation: a plan that crossed to
 * the browser and came back is a list of products the browser could have
 * rewritten. Everything the user actually decided — the mapping, the merges,
 * the warehouse — is small, declarative, and re-validated on the way in.
 */
export async function commitImportAction(
  request: CommitRequest,
): Promise<CommitState> {
  let done;
  try {
    const { plan, resource, session } = await derivePlan(request);

    if (plan.needsWarehouse && !request.warehouseId) {
      return { error: "NO_WAREHOUSE" };
    }

    done = await commitImport({
      resource,
      plan,
      warehouseId: request.warehouseId,
      fileName: session.fileName,
    });

    revalidatePath(`/${resource.key}`);
  } catch (error) {
    const code = codeFor(error);
    if (code === "UNKNOWN") throw error;
    return { error: code };
  }

  const params = new URLSearchParams({
    step: "done",
    file: request.file,
    name: request.name,
    map: request.map,
    created: String(done.created),
    failed: String(done.failed),
    skipped: String(done.skipped),
    brands: String(done.manufacturersCreated),
    categories: String(done.categoriesCreated),
    stock: String(done.stockRows),
  });
  if (request.sheet !== undefined) params.set("sheet", String(request.sheet));
  if (request.header !== undefined) params.set("header", String(request.header));

  redirect(`/${request.resource}/import?${params.toString()}`);
}
