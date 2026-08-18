import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac/session";

// The chrome-free shell for printable documents. Deliberately outside (app): a
// document page carries no topbar, sidebar or theme — what's on screen is what
// comes out of the printer. Auth is still checked here (the service enforces the
// permission too; this just sends a signed-out user to the login page instead of
// throwing).
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <>
      {/* Paper SIZE is not here: `DocumentSheet` emits its own `@page` rule so a
          receipt can be A5 on the same layout that serves an A4 invoice. What
          stays is everything that is true of any document — the screen
          backdrop, and the pagination rules below, which were measured against
          Gecko's fragmentation behaviour rather than guessed. */}
      <style>{`
        @media screen {
          .print-root { background: #71717a1a; padding: 2rem 1rem; min-height: 100%; }
          .doc-sheet { box-shadow: 0 2px 16px rgb(0 0 0 / 0.18); }
        }
        @media print {
          .print-root { background: none; padding: 0; }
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
