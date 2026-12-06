import "server-only";
import puppeteer, { type Browser } from "puppeteer-core";
import { pageMargins } from "./config";

// ---------------------------------------------------------------------------
// Server-side PDF rendering (#2). One headless Chromium lays out every printed
// document, so the page breaks are the same whichever browser asked for it —
// the whole reason this exists. The documents themselves are unchanged HTML
// print routes; Chromium loads them as the requesting user and prints them.
//
// One browser per server process, a fresh page per render, and a small
// concurrency cap so a burst of prints cannot exhaust the VPS. The browser is
// launched on the first print and closed after a few idle minutes: it holds
// ~700 MB, and prints come in bursts with long quiet gaps between them.
// ---------------------------------------------------------------------------

const MAX_CONCURRENT = 2;
const QUEUE_TIMEOUT_MS = 20_000;
const RENDER_TIMEOUT_MS = 30_000;
const IDLE_CLOSE_MS = 5 * 60_000;

// Survives dev hot reloads, which would otherwise leak one Chromium per edit.
const store = globalThis as unknown as { __makhzanPrintBrowser?: Promise<Browser> | null };

function executablePath(): string {
  return process.env.CHROMIUM_PATH || "/usr/bin/chromium-browser";
}

function getBrowser(): Promise<Browser> {
  if (!store.__makhzanPrintBrowser) {
    const launching = puppeteer
      .launch({
        executablePath: executablePath(),
        headless: true,
        // --no-sandbox: the container runs Chromium as an unprivileged user with
        // no user namespaces, and it only ever loads this app's own pages.
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
      })
      .then((browser) => {
        // Only forget this browser if it is still the current one: an idle close
        // followed by a new print may already have launched its replacement.
        browser.on("disconnected", () => {
          if (store.__makhzanPrintBrowser === launching) store.__makhzanPrintBrowser = null;
        });
        return browser;
      })
      .catch((error) => {
        if (store.__makhzanPrintBrowser === launching) store.__makhzanPrintBrowser = null;
        throw error;
      });
    store.__makhzanPrintBrowser = launching;
  }
  return store.__makhzanPrintBrowser;
}

// --- Concurrency cap ----------------------------------------------------------

let active = 0;
const waiting: (() => void)[] = [];
let idleTimer: ReturnType<typeof setTimeout> | null = null;

export class PrintBusyError extends Error {}

function cancelIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}

function closeWhenIdle() {
  cancelIdleClose();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (active > 0) return;
    const current = store.__makhzanPrintBrowser;
    store.__makhzanPrintBrowser = null;
    current?.then((browser) => browser.close()).catch(() => undefined);
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

async function acquire(): Promise<void> {
  cancelIdleClose();
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      const at = waiting.indexOf(go);
      if (at >= 0) waiting.splice(at, 1);
      reject(new PrintBusyError("print queue timeout"));
    }, QUEUE_TIMEOUT_MS);
    function go() {
      clearTimeout(timer);
      active++;
      resolve();
    }
    waiting.push(go);
  });
}

function release() {
  active--;
  const next = waiting.shift();
  if (next) next();
  else if (active === 0) closeWhenIdle();
}

// --- Rendering ----------------------------------------------------------------

export type RenderResult =
  | { ok: true; pdf: Uint8Array; fileName: string; overflow: boolean }
  | { ok: false; status: number };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The strip at the foot of every page: the company's footer line and
 * "page X of Y". Drawn by Chromium in the bottom margin, in its own isolated
 * context — which is why the font size and family are spelled out here and why
 * the fonts are the system's (installed in the image), not the page's.
 */
function footerTemplate(opts: { lang: string; footer: string; side: string }): string {
  const ar = opts.lang === "ar";
  const page = ar
    ? `صفحة <span class="pageNumber"></span> من <span class="totalPages"></span>`
    : `Page <span class="pageNumber"></span> of <span class="totalPages"></span>`;
  return `<div dir="${ar ? "rtl" : "ltr"}" style="width:100%;box-sizing:border-box;padding:0 ${opts.side};display:flex;justify-content:space-between;gap:8mm;font-size:7.5pt;color:#52525b;font-family:'IBM Plex Sans Arabic','Noto Sans Arabic','Noto Sans',sans-serif;-webkit-print-color-adjust:exact;"><span>${escapeHtml(opts.footer)}</span><span style="white-space:nowrap">${page}</span></div>`;
}

/**
 * Loads one print route as the requesting user and prints it to PDF.
 *
 * `cookie` is the user's own Cookie header, forwarded verbatim, so the route's
 * `guardPage` sees exactly the person who asked — never a service account. A
 * route that answers 403/404, or bounces to the login page, comes back as that
 * status and no PDF is made.
 */
export async function renderPdf({
  url,
  cookie,
  paper,
}: {
  url: string;
  cookie: string;
  paper: Parameters<typeof pageMargins>[0];
}): Promise<RenderResult> {
  await acquire();
  const browser = await getBrowser().catch((error) => {
    release();
    throw error;
  });
  const page = await browser.newPage().catch((error) => {
    release();
    throw error;
  });
  try {
    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.setExtraHTTPHeaders({ cookie });
    const response = await page.goto(url, { waitUntil: "networkidle0" });
    const status = response?.status() ?? 500;
    if (status >= 400) return { ok: false, status };
    if (new URL(page.url()).pathname.startsWith("/login")) return { ok: false, status: 401 };

    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const meta = await page.evaluate(() => {
      const read = (name: string) =>
        document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
      const sheet = document.querySelector<HTMLElement>(".doc-sheet");
      return {
        title: read("print-filename"),
        footer: read("print-footer"),
        lang: read("print-lang") || document.documentElement.lang,
        // Wider than the paper means a column would be cut off. Flagged, never
        // silently clipped: the print screen tells the person to untick some.
        overflow: sheet ? sheet.scrollWidth > sheet.clientWidth + 2 : false,
      };
    });

    const margin = pageMargins(paper);
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: footerTemplate({ lang: meta.lang, footer: meta.footer, side: margin.side }),
      margin: { top: margin.top, bottom: margin.bottom, left: margin.side, right: margin.side },
    });
    return { ok: true, pdf, fileName: meta.title || "document", overflow: meta.overflow };
  } finally {
    await page.close().catch(() => undefined);
    release();
  }
}
