# Print engine redesign (#2)

Date: 2026-10-22. Status: approved design, not built.
Mockup the user approved: https://claude.ai/artifact/Pa1mZ5LfxvCS6WPbpLHGta (an invoice on the new print screen).

## Why

Printing today is "open a web page, press the browser's Print". Two problems:

1. **Pagination differs by browser.** Chrome, Firefox and Edge break pages differently. The print layout (`app/(print)/layout.tsx`) is full of workarounds measured against one engine (Gecko) and still goes wrong elsewhere.
2. **Clients want control.** For example, on an invoice or delivery note a client wants only some columns. Today every document prints one fixed way.

## Goals

- **The server makes the PDF.** Every user gets the same pages whatever browser they use. Every page carries a "page X of Y" number. The table header repeats on each page. The totals appear once, at the end.
- **A print screen** with options on the side and a live preview, as in the mockup. Its two actions, **Print** and **Download PDF**, both use the same server-made PDF.
- **The person printing chooses**, each time:
  - **Columns of the main table.** All are ticked by default. The column that names the line (the item name, for example) can't be unticked.
  - **Paper:** A4 or A5. Wide lists also keep A4 landscape (see below).
  - **Document language:** Arabic or English, independent of the app's language.
  - **Prices and totals on/off**, only on documents that show money. Off hides every money column and the totals block, including the amount in words.
  - **Notes on/off** and **signature block on/off**, where the document has them.
  - **"Copy" stamp** (نسخة / COPY), off by default.
  - **Terms on/off** (on by default). Terms print only on invoices (including vendor bills and credit notes), orders and delivery notes, once, at the end after the totals. Payslips, vouchers, statements and stock lists never show them, and have no toggle. (Agreed with the user.)
- **A5 must never cut a column off silently.** On A5 the type steps down a little and long text (item names) wraps onto more lines. If the ticked columns still can't fit the width, the options panel says so ("Too many columns for A5: untick some or use A4"). Nothing is clipped. (Agreed with the user.)
- **The choices are remembered** per user, per document type. Next time the screen opens with that user's last choices for that type.
- **The company sets once**, in Settings: logo and stamp (these already exist on `Organization`), plus new **footer text** and **terms**, each in Arabic and English.
- **Every printed document** moves to the new engine: sale invoice, vendor bill, credit notes / returns, sale order, purchase order, delivery note, purchase receipt, bank voucher, payslip, statement of account, count sheet, reorder list, and report prints.

## Non-goals

- Thermal and receipt printers. All printing is on A4 or A5.
- Reordering columns, renaming columns, or a template designer.
- Printing stock transfers (#17). That is the next task, built on this engine. The engine must make adding a new document type cheap.
- Fixing statement balances (#4, #8, #9). Those stay at the very end of the backlog. The statement only changes here as far as the engine touches its printing.
- Emailing PDFs. It is natural to add later, but not in this task.

## Anti-goals (would count as failure even if it "works")

- Different page breaks in different browsers. The browser's own print dialog must never lay out the document.
- A row split across two pages, or a page that starts with an unlabelled table (no repeated header).
- A "Total" or "Closing balance" printed at the foot of page 1 of a multi-page document.
- Broken Arabic: wrong letter shaping, numbers jumping to the wrong end of mixed-script text. Every user-typed string must stay wrapped in `<bdi>`, as `components/document/document-sheet.tsx` requires today.
- Blank trailing pages.
- A print screen that is slow enough to feel broken. If a preview needs more than about 2 s, the screen must show that it's working.

## Constraints

- Self-hosted Docker deploy (`Dockerfile`: `node:22-alpine`, Next standalone; `docker-compose.yml`), behind host nginx. The server may have no internet access at render time, so fonts and images must come from the app itself.
- Fonts already come from `next/font` (Plex Sans, Plex Arabic, Plex Mono, Naskh) and are self-hosted at build time.
- Documents are server components with no `Decimal` crossing to the client (existing rule).
- Permissions: printing a document keeps today's permission for that document (`guardPage` on each print route). The PDF endpoint must enforce the same check. It must never become a way to read a document you couldn't open.
- Existing paper styles live in `app/globals.css` ("The paper stylesheet": `.doc-table`, `.doc-title`, and so on) and in the shared parts in `components/document/`. Build on those; don't fork a second look.

## Decided

- Server-side PDF rendered by **headless Chromium** from our own HTML document pages. Not a PDF library (for example react-pdf): that would mean rewriting every document, and Arabic support there is weaker. (Agreed with the user.)
- The options listed under Goals, in that shape. The item-name column is locked. "Prices off" also hides the totals. Choices are remembered per user and per document type. (Agreed with the user.)
- The print screen layout is as in the mockup: a top bar with Back, the document title, Download PDF and Print; an options panel; the preview. (Approved by the user.)

## My calls (the builder may revisit these with a reason)

- **Where Chromium runs:** `puppeteer-core` inside the app container, using Alpine's `chromium` package (`apk add chromium` plus a font package for fallback glyphs). In dev, use a local Chrome path from an env var (for example `CHROMIUM_PATH`). Keep one warm browser per server process and open a fresh page per render. Close pages on every path, including errors. Limit concurrency to a small number (for example 2) so a burst of prints can't exhaust the VPS. A separate container (for example Gotenberg) was the alternative. I passed on it because it would need to authenticate back into the app to fetch the page.
- **How Chromium gets the page:** the PDF route (for example `GET /api/print/<docType>/<id>?…options`) checks the user's permission. It then has Chromium load the existing print route on the app's own internal address (`http://127.0.0.1:$PORT/...`) with the options in the query string, forwarding the requesting user's session cookie, so the page renders exactly as that user may see it. Do not use a shared service account.
- **Page numbers** come from Chromium's PDF `footerTemplate` (`pageNumber` / `totalPages`), localized and set right-to-left for Arabic. The company footer text can go in the same template, or at the end of the document flow; the builder picks whichever keeps it on every page cleanly.
- **The preview is the real PDF**, shown in an `<iframe>` and re-requested (debounced) when an option changes. That way the preview can't disagree with the printout. **Print** calls `print()` on that iframe. If a browser blocks that, fall back to opening the PDF in a new tab. The old HTML print route stays as the page Chromium renders. Users never press the browser's Print on it any more.
- **Option storage:** a new `printOptions Json?` column on `UserPreference`, keyed by document type (`{ "invoice": {...}, "delivery": {...} }`). Parse it with a schema. Unknown or stale keys, such as a column that no longer exists, are ignored rather than failing.
- **Company footer and terms:** new nullable columns on `Organization`: `docFooterAr`, `docFooterEn`, `docTermsAr`, `docTermsEn`. They are edited on the existing organization settings page, next to the logo and stamp.
- **Language:** a document renders in the chosen document language (its dictionary, its number and date formatting, and `nameAr` vs `name` for the company), whatever the UI locale. The print screen's own controls stay in the UI language.
- **A4 landscape** (`SHEET_SIZES.A4L`) stays available, but only for the wide lists that already use it (count sheet, reorder, and wide reports). One-record documents offer A4 and A5 only.
- **Which options each document gets.** Columns: every column of a document's main table is a choice, except the line-naming column. Prices/totals: only documents that show money. Notes and signature: only documents that have them. Each document type declares its columns and options in one place (a per-type registry), so the print screen, the option parser and the PDF route all read the same list. Transfers (#17) then become one new registry entry plus a document component.
- **Existing conditional columns stay conditional.** For example, the invoice hides its tax column when no line has tax. A hidden-by-data column simply doesn't appear in the column list.
- **Copy stamp** is a manual toggle. It is not set automatically on reprint.
- **Shared remembered options:** sale invoice, vendor bill and credit note share one remembered set ("invoice"). The other document types each have their own set.
- **First print:** with no remembered choices, the document language follows the user's UI language.
- **Busy server:** when the render concurrency limit is reached, requests queue briefly. If the wait is too long, they fail with a clear "try again" message, never a hang.
- **Detecting A5 overflow:** the builder picks the method. For example, measure the table's width against the content box during the Chromium render and return a flag the print screen can read (a response header works).

## Left to the builder

- The exact registry shape, the route names and the query-string format.
- How to tear out the Gecko-specific workarounds in `app/(print)/layout.tsx` once Chromium is the only renderer.
- Whether report prints (`app/(print)/reports/[key]/print`) get column choices, or only paper and language. Their columns come from report definitions, so pick what fits.
- The docs and test approach. At minimum: unit tests for option parsing and column filtering, and one end-to-end check that a long statement renders as a multi-page PDF with repeated headers and no blank last page.
- The Dockerfile change, and a note in `DEPLOY.md`. Also a What's New entry in `lib/releases.ts`.
