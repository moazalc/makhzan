import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { CellValue } from "@/lib/import/coerce";
import type { ImportSession } from "@/lib/import/session";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Screen 2 (§11.2). Shown ONLY when there is something to decide — more than
// one sheet, or a header that is not row 1. The ordinary case never sees it.
//
// A plain GET form, with no client state at all. Every answer this screen can
// give is already a URL parameter the next screen reads (D48), so "apply" is
// just a link the browser builds from the controls — which is also why the
// back button out of the mapping screen returns here with the same answer
// showing.
// ---------------------------------------------------------------------------

/** How much of the file to show around the detected header. */
const PREVIEW_ROWS = 10;
const PREVIEW_COLUMNS = 8;

export function SheetStep({
  session,
  sheetRows,
  dict,
}: {
  session: ImportSession;
  /** The chosen sheet's rows, header included — this screen shows the top. */
  sheetRows: CellValue[][];
  dict: Dictionary;
}) {
  const t = dict.productsImport.sheet;
  const sheet = session.sheets[session.sheetIndex];

  // Windowed around the header rather than from row 1, because a file with
  // eight decorative rows would otherwise preview eight blank ones and none of
  // the data the choice is about.
  const start = Math.max(0, session.headerRow - 2);
  const window = sheetRows.slice(start, start + PREVIEW_ROWS);
  const width = Math.min(
    PREVIEW_COLUMNS,
    Math.max(1, ...window.map((row) => row.length)),
  );

  return (
    <form method="get" className="space-y-6">
      <input type="hidden" name="file" value={session.token} />
      <input type="hidden" name="name" value={session.fileName} />

      <p className="max-w-prose text-sm text-muted-foreground">
        {t.found
          .replace("{rows}", String(session.rows.length))
          .replace("{sheet}", sheet?.name ?? "")
          // Spreadsheets count from 1 and so does the person reading one.
          .replace("{row}", String(session.headerRow + 1))}
      </p>

      <div className="grid gap-4 sm:grid-cols-2 sm:max-w-xl">
        <Field id="import-sheet" label={t.sheetLabel}>
          <Select
            id="import-sheet"
            name="sheet"
            defaultValue={String(session.sheetIndex)}
          >
            {session.sheets.map((each) => (
              <option key={each.index} value={each.index}>
                {t.sheetOption
                  .replace("{name}", each.name)
                  .replace("{rows}", String(each.rows))}
              </option>
            ))}
          </Select>
        </Field>

        <Field id="import-header" label={t.headerLabel} hint={t.headerHint}>
          <Input
            id="import-header"
            name="header"
            type="number"
            min={1}
            max={sheetRows.length}
            // Both the box and the URL are ONE-based, because both are read
            // by people. The single conversion to the parser's zero-based
            // index lives in the page, not scattered through the form.
            defaultValue={session.headerRow + 1}
          />
        </Field>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">{t.preview}</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <tbody>
              {window.map((row, offset) => {
                const rowIndex = start + offset;
                const isHeader = rowIndex === session.headerRow;
                return (
                  <tr
                    key={rowIndex}
                    className={cn(
                      "border-b last:border-b-0",
                      isHeader && "bg-accent/60 font-medium",
                    )}
                  >
                    <th
                      scope="row"
                      className="w-14 border-e px-2 py-1.5 text-start text-xs font-normal tabular-nums text-muted-foreground"
                    >
                      {rowIndex + 1}
                    </th>
                    {Array.from({ length: width }, (_, column) => (
                      <td
                        key={column}
                        className="max-w-[14rem] truncate px-2 py-1.5"
                      >
                        {cellText(row[column])}
                      </td>
                    ))}
                    {isHeader && (
                      <td className="whitespace-nowrap px-2 py-1.5 text-xs text-muted-foreground">
                        {t.headerBadge}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two submits on one GET form. `step` comes from whichever button was
          pressed, so "apply" re-renders this screen with the new window and
          "continue" moves on — with no client state in between. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" name="step" value="sheet" variant="outline">
          {t.apply}
        </Button>
        <Button type="submit" name="step" value="map">
          {t.continue}
        </Button>
      </div>
    </form>
  );
}

function cellText(cell: CellValue): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell);
}
