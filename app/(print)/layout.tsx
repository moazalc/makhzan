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
      {/* Paper geometry + a screen-only preview backdrop. Kept here rather than
          in globals.css so nothing in the app pays for it. */}
      <style>{`
        @page { size: A4; margin: 0; }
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
             .doc-table so a one-page invoice is unaffected. */
          .doc-table thead { display: table-header-group; }
          .doc-table tfoot { display: table-row-group; }
          .doc-table tr { break-inside: avoid; }
        }
      `}</style>
      <div className="print-root flex-1">{children}</div>
    </>
  );
}
