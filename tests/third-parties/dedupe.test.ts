import { describe, expect, it } from "vitest";
import { partyDupeKeys } from "@/modules/third-parties/dedupe";

// ---------------------------------------------------------------------------
// Which of a party's fields are evidence of identity. Pure — the query that
// USES these keys is tested against the database in duplicates.test.ts.
//
// The row shape here is the one `toData` produces, not the raw form input:
// an INDIVIDUAL's `name` is already firstName + lastName by then, and keying
// off the raw fields would mean this file re-implementing that join and the
// two drifting.
// ---------------------------------------------------------------------------

const party = (over: Partial<Parameters<typeof partyDupeKeys>[0]> = {}) => ({
  name: "شركة النور",
  phone: null,
  mobile: null,
  email: null,
  ...over,
});

describe("partyDupeKeys", () => {
  it("keys the name", () => {
    expect(partyDupeKeys(party())).toEqual(["name:شركه النور"]);
  });

  it("keys phone and mobile under ONE kind", () => {
    // The same handset written into the phone box of one record and the mobile
    // box of another is the same handset. Two kinds would not cross-match.
    const withPhone = partyDupeKeys(party({ phone: "0912345678" }));
    const withMobile = partyDupeKeys(party({ mobile: "0912345678" }));
    expect(withPhone).toContain("phone:912345678");
    expect(withMobile).toContain("phone:912345678");
  });

  it("keys the email", () => {
    expect(partyDupeKeys(party({ email: "Ahmed@Nour.LY" }))).toContain(
      "email:ahmed@nour.ly",
    );
  });

  it("emits each key once when phone and mobile hold the same number", () => {
    const keys = partyDupeKeys(party({ phone: "0912345678", mobile: "+218912345678" }));
    expect(keys.filter((k) => k === "phone:912345678")).toHaveLength(1);
  });

  it("omits fields that normalize to nothing", () => {
    expect(partyDupeKeys(party({ phone: "", mobile: "12345", email: null }))).toEqual([
      "name:شركه النور",
    ]);
  });

  it("returns no keys at all for a row with nothing identifying", () => {
    // A party this empty cannot be created by the form, but an import or a
    // future caller could try; returning [] means it matches nobody rather
    // than matching everybody with the same blank.
    expect(partyDupeKeys(party({ name: "" }))).toEqual([]);
  });
});
