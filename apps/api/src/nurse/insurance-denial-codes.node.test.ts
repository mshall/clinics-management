/** CM06: denial ageing buckets and the coded reason list (unique codes, both languages). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ageing, DENIAL_REASONS } from "./insurance-denial-codes";

describe("CM06 denial codes and ageing", () => {
  it("buckets at the 30/60/90-day edges; a future date counts as 0 days", () => {
    const now = new Date("2027-03-31T12:00:00Z");
    const ago = (d: number) => new Date(now.getTime() - d * 86_400_000);
    assert.deepEqual([0, 30, 31, 60, 61, 90, 91].map((d) => ageing(ago(d), now).bucket), ["0_30", "0_30", "31_60", "31_60", "61_90", "61_90", "OVER_90"]);
    assert.equal(ageing(new Date(now.getTime() + 86_400_000), now).days, 0);
  });
  it("every reason has a unique code and an English and Arabic label", () => {
    assert.equal(new Set(DENIAL_REASONS.map((r) => r.code)).size, DENIAL_REASONS.length);
    for (const r of DENIAL_REASONS) assert.ok(r.en.length > 3 && /[؀-ۿ]/.test(r.ar), r.code);
  });
});
