import { getDictionary, type Dictionary } from "@/lib/i18n/dictionaries";
import { getDirection, type Locale } from "@/lib/i18n/config";
import { getLocale } from "@/lib/i18n/locale";
import type { Calendar } from "@/lib/calendar/config";
import { documentCalendar } from "@/lib/preferences";
import {
  RENDER_PARAM,
  docSpec,
  optionsFromQuery,
  pageMargins,
  printView,
  type PrintDocType,
  type PrintView,
} from "@/lib/print/config";
import { baseOptions, rememberedOptions } from "@/lib/print/preferences";
import { SHEET_SIZES } from "@/components/document/document-sheet";
import { getSettings } from "@/modules/settings/service";
import { PrintScreen } from "./print-screen";

type Query = Record<string, string | string[] | undefined>;

export type PrintRenderContext = {
  view: PrintView;
  locale: Locale;
  dict: Dictionary;
  calendar: Calendar;
  /** The company's terms in the document's language, or null. */
  terms: string | null;
  /** The "Copy" stamp text when this print asked for it, else null. */
  stamp: string | null;
};

/**
 * Every print route is two things on one URL:
 *
 * - **The print screen** (no `p_render`): options on the side, the real PDF as
 *   the preview. This is where every "Print" button in the app lands.
 * - **The render page** (`p_render=1`): the bare document laid out with the
 *   options in the query string. Only the PDF route's Chromium loads it; nobody
 *   presses the browser's Print on it.
 *
 * The route itself does its permission check and data read first, so both
 * halves are behind the same `guardPage`.
 */
export async function PrintRoute({
  type,
  searchParams,
  backHref,
  heading,
  fileName,
  available,
  currencies = [],
  render,
}: {
  type: PrintDocType;
  searchParams: Query;
  backHref: string;
  /** The print screen's title, in the reader's language. */
  heading: (dict: Dictionary) => string;
  /** The PDF's name, without the extension — usually the document's number. */
  fileName: string;
  /** Column keys this particular document has data for (default: all). */
  available?: string[];
  /** The currencies this document can be shown in, the one it opens on first. */
  currencies?: string[];
  render: (ctx: PrintRenderContext) => React.ReactNode;
}) {
  const uiLocale = await getLocale();

  if (searchParams[RENDER_PARAM] === "1") {
    const opts = optionsFromQuery(type, searchParams, await baseOptions(type, uiLocale));
    const view = printView(type, opts);
    const locale = opts.lang;
    const [dict, calendar, settings] = await Promise.all([
      getDictionary(locale),
      documentCalendar(),
      getSettings(),
    ]);
    const terms = (locale === "ar" ? settings.invoiceFooterAr : settings.invoiceFooterEn) ?? null;
    const footer = (locale === "ar" ? settings.documentFooterAr : settings.documentFooterEn) ?? "";
    const margin = pageMargins(opts.paper);

    return (
      <div lang={locale} dir={getDirection(locale)} className="print-render">
        {/* Read by the PDF route: the file name, and the footer line Chromium
            draws beside the page number on every page. A meta rather than
            <title>: the app's own metadata title outranks one set here. */}
        <meta name="print-filename" content={fileName} />
        <meta name="print-footer" content={footer} />
        <meta name="print-lang" content={locale} />
        {render({
          view,
          locale,
          dict,
          calendar,
          terms,
          stamp: view.copy ? dict.printing.copyStamp : null,
        })}
        {/* After the document, so it outranks the sheet's own `@page`: in a
            PDF the margins belong to the page (the footer lives in them), not
            to the sheet's padding. */}
        <style>{`
          @page { size: ${SHEET_SIZES[opts.paper].css}; margin: ${margin.top} ${margin.side} ${margin.bottom}; }
          @media print {
            .print-render .doc-sheet { padding: 0 !important; }
            /* Paper is white past the end of the document too. Without this the
               app's off-white page shows under the last page's empty half. */
            html, body, .print-root { background: #fff !important; }
          }
        `}</style>
      </div>
    );
  }

  const [dict, initial] = await Promise.all([getDictionary(uiLocale), rememberedOptions(type, uiLocale)]);
  const spec = docSpec(type);
  const t = dict.printing;
  const keep = available ? new Set(available) : null;

  return (
    <PrintScreen
      type={type}
      initial={{ ...initial, currency: currencies[0] ?? null }}
      currencies={currencies}
      backHref={backHref}
      heading={heading(dict)}
      papers={spec.papers.map((p) => ({ value: p, label: t.papers[p] }))}
      toggles={spec.toggles.map((key) => ({ key, label: t.toggles[key] }))}
      columns={spec.columns
        .filter((c) => !keep || keep.has(c.key))
        .map((c) => ({
          key: c.key,
          label: t.cols[c.key as keyof typeof t.cols] ?? c.key,
          locked: Boolean(c.locked),
          money: Boolean(c.money),
        }))}
      labels={{
        back: t.back,
        print: t.print,
        download: t.download,
        preview: t.preview,
        paper: t.paper,
        language: t.language,
        currency: t.currency,
        columns: t.columns,
        all: t.all,
        always: t.always,
        pricesHidden: t.pricesHidden,
        show: t.show,
        copy: t.copy,
        remembered: t.remembered,
        loading: t.loading,
        slow: t.slow,
        overflow: t.overflow,
        busy: t.busy,
        failed: t.failed,
        popupBlocked: t.popupBlocked,
      }}
    />
  );
}
