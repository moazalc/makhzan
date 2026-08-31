import { dupeKey } from "@/lib/dupe-keys";

// ---------------------------------------------------------------------------
// The comparison keys stored on `ThirdParty.dupeKeys`, and the only place that
// decides which of a party's fields are evidence of identity.
//
// It takes the row shape `toData` produces rather than the raw form input,
// because an INDIVIDUAL's `name` is already firstName + lastName by then.
// Keying off the raw fields would mean re-implementing that join here and
// having the two quietly disagree the first time either changed.
//
// Address is deliberately not keyed. Two brothers at one shop address are two
// customers, and a shared address is the normal case in a family business —
// keying it would warn on almost every second party in the book.
// ---------------------------------------------------------------------------

// Every field optional and nullable: the same shape has to be satisfiable by a
// parsed form input (absent fields are `undefined`) and by a database row
// (absent fields are `null`).
export type PartyDupeSource = {
  name?: string | null;
  phone?: string | null;
  mobile?: string | null;
  email?: string | null;
};

export function partyDupeKeys(row: PartyDupeSource): string[] {
  const keys = [
    dupeKey("name", row.name),
    // One kind for both boxes: the same handset written as a "phone" on one
    // record and a "mobile" on another has to cross-match.
    dupeKey("phone", row.phone),
    dupeKey("phone", row.mobile),
    dupeKey("email", row.email),
  ];
  return [...new Set(keys.filter((k): k is string => k !== null))];
}
