/**
 * The table chrome, in one place.
 *
 * DataTable and StaticTable are deliberately separate components — one is
 * URL-driven, the other is a fixed sub-table — but they must not *look*
 * different, and they had drifted apart before by a padding value here and a
 * border colour there. These are the shared classes; the row banding and hover
 * that go with them live in the `.data-grid` rules in app/globals.css.
 *
 * Sizing is tuned for legibility over density: the app is read all day by
 * people who are not going to lean into the screen. Cells are `text-base`
 * (17px at our root size) rather than the 14px this started at, and a row is
 * roughly 52px tall, which is comfortably past the 44px touch target too.
 */

/** The scroll container that frames the table. */
export const TABLE_FRAME =
  "overflow-x-auto rounded-lg ring-1 ring-border bg-card";

/** The <table> itself. `data-grid` opts into the banding/hover rules. */
export const TABLE = "data-grid w-full text-base";

/** The header band. Darker than the old muted/50 so it reads as a header. */
export const TABLE_HEAD = "bg-muted text-foreground";

/**
 * A header cell. Same size as the body rather than smaller — a column name you
 * have to hunt for defeats the point of having one.
 */
export const TH = "whitespace-nowrap px-4 py-3 text-start text-base font-semibold";

/** A body cell. */
export const TD = "px-4 py-3.5 align-middle";

/** A body row. Banding and hover come from `.data-grid`, not from here. */
export const TR = "border-t border-border transition-colors";

/** The "nothing here" cell that spans the whole table. */
export const TD_EMPTY = "px-4 py-14 text-center text-base text-muted-foreground";
