import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac/session";
import { getSettings } from "@/modules/settings/service";

// The chrome-free shell for printable documents. Deliberately outside (app): a
// document page carries no topbar, sidebar or theme. Auth is still checked here
// (the service enforces the permission too; this just sends a signed-out user to
// the login page instead of throwing).
//
// Since the print engine (#2) the paper is laid out by the server's headless
// Chromium (lib/print/pdf.ts), not by whichever browser the reader uses. The
// print rules below were first measured against Gecko; they are kept because
// they are right for Chromium too and harmless if someone prints a render page
// by hand.
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!(await getSettings()).setupComplete) redirect("/setup");

  return (
    <>
      {/* Paper SIZE is not here: `DocumentSheet` emits its own `@page` rule so a
          receipt can be A5 on the same layout that serves an A4 invoice. What
          stays is everything that is true of any document — the screen
          backdrop, and the pagination rules below, which were measured against
          Gecko's fragmentation behaviour rather than guessed. */}
      <style>{`
        /* Whatever language the reader's app is in: Plex Arabic carries the Latin
           letters too. With only the Latin face named, the server's Chromium falls
           back to a font that draws Arabic letters unjoined. */
        .print-root { font-family: var(--font-plex-arabic), var(--font-plex-sans), sans-serif; }
        @media screen {
          .print-root { background: #71717a1a; padding: 2rem 1rem; min-height: 100%; }
          .doc-sheet { box-shadow: 0 2px 16px rgb(0 0 0 / 0.18); }
        }
        @media print {
          /* THE BLANK SECOND SHEET. The root layout dresses the app in
             full-viewport chrome — html.h-full, body.min-h-full flex flex-col —
             and a print route inherits all of it. Against a zero-margin @page
             that pins the content box to exactly one page height, and sub-pixel
             rounding then spills a hairline onto a second sheet: every one-page
             document printed as two. Released here rather than in the root
             layout, which is right for the app and only wrong on paper. */
          html, body { height: auto; min-height: 0; }
          .print-root { background: none; padding: 0; display: block; flex: none; }
          .no-print { display: none !important; }
          .doc-sheet { width: auto; min-height: auto; box-shadow: none; }
          /* A statement of account is the one document here that routinely runs
             past a single sheet. Without these, page 3 is a wall of unlabelled
             numbers and a row can be sliced in half by the page edge. Scoped to
             .doc-table so a one-page invoice is unaffected.
             Firefox repeats a <thead> by default, so the first rule is belt and
             braces for other engines rather than something we rely on.
             There is deliberately NO tfoot rule here: display:table-row-group
             made Gecko emit a blank page either side of the totals, and the
             browser default (table-footer-group) repeats the totals on EVERY
             page — on a statement, a "Closing balance" at the foot of page 1 is
             worse than a rendering bug. Documents that paginate put their totals
             in <tbody> instead. Both measured; see docs/gaps.md history. */
          .doc-table thead { display: table-header-group; }
          .doc-table tr { break-inside: avoid; }
          /* Opt-in, for sheets that can run past one page: the flex column that
             pins a short document's footer to the bottom of the sheet fragments
             badly in Gecko and leaves a trailing blank page. Single-page
             documents keep the flex and their pinned footer. */
          .doc-sheet-flow { display: block; }
        }
      `}</style>
      <div className="print-root flex-1">{children}</div>
    </>
  );
}
