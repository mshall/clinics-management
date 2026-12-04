import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { improvement, INSTRUMENTS, instrumentByCode, instrumentsFor, instrumentUsable, scoreInstrument, type Instrument } from "./instruments";

const get = (c: string) => instrumentByCode(c) as Instrument;

describe("shared clinical instruments (N01, T02)", () => {
  it("every instrument is well formed: AR and EN text, bands cover the whole score range without gaps or overlap", () => {
    const ar = /[؀-ۿ]/;
    for (const i of INSTRUMENTS) {
      assert.ok(i.name.en && ar.test(i.name.ar), i.code);
      for (const it of i.items) {
        assert.ok(it.label.en && ar.test(it.label.ar), `${i.code}.${it.id}`);
        if (it.kind === "choice") for (const o of it.options) assert.ok(o.label.en && ar.test(o.label.ar), `${i.code}.${it.id}.${o.value}`);
      }
      const step = i.scoring === "mean" ? 0.1 : 1;
      for (let s = i.minScore; s <= i.maxScore + 1e-9; s = Math.round((s + step) * 10) / 10) {
        const hits = i.bands.filter((b) => s >= b.min && s <= b.max);
        assert.equal(hits.length, 1, `${i.code} score ${s} in ${hits.length} bands`);
      }
      for (const t of Object.values(i.triggers)) assert.ok(t && t.message.en && ar.test(t.message.ar), `${i.code} trigger`);
    }
  });

  it("Norton: a bed-bound elderly patient scores high pressure-injury risk and gets repositioning tasks", () => {
    const r = scoreInstrument(get("NORTON"), { physical: "2", mental: "3", activity: "1", mobility: "2", continence: "3" });
    assert.equal(r.score, 11);
    assert.equal(r.band, "HIGH");
    assert.deepEqual(r.triggers[0]!.tasks.map((t) => t.code), ["REPOSITION_2H", "SKIN_CHECK", "PRESSURE_SURFACE"]);
    assert.equal(scoreInstrument(get("NORTON"), { physical: "4", mental: "4", activity: "4", mobility: "4", continence: "4" }).band, "LOW");
    assert.equal(scoreInstrument(get("NORTON"), { physical: "3", mental: "3", activity: "3", mobility: "3", continence: "2" }).band, "MEDIUM");
  });

  it("GCS and AVPU: 8 or less, P or U are CRITICAL (escalation required); boundaries exact", () => {
    const g = (e: string, v: string, m: string) => scoreInstrument(get("GCS"), { eye: e, verbal: v, motor: m });
    assert.equal(g("4", "5", "6").score, 15);
    assert.equal(g("2", "2", "4").band, "CRITICAL");
    assert.equal(g("2", "2", "4").triggers[0]!.level, "CRITICAL");
    assert.equal(g("3", "3", "3").band, "MODERATE");
    assert.equal(g("4", "4", "5").band, "MILD");
    assert.equal(scoreInstrument(get("AVPU"), { response: "U" }).triggers[0]!.level, "CRITICAL");
    assert.equal(scoreInstrument(get("AVPU"), { response: "A" }).triggers.length, 0);
  });

  it("Morse and MUST boundaries; PSFS mean of activities; NRS bands", () => {
    const m = (h: string, s: string, a: string, iv: string, gt: string, mt: string) => scoreInstrument(get("MORSE_FALL"), { history: h, secondary: s, aid: a, iv, gait: gt, mental: mt });
    assert.equal(m("no", "no", "none", "no", "normal", "oriented").band, "LOW");
    assert.equal(m("yes", "no", "none", "no", "normal", "oriented").band, "MEDIUM"); // 25
    assert.equal(m("yes", "yes", "crutch", "no", "normal", "oriented").band, "HIGH"); // 55
    assert.equal(scoreInstrument(get("MUST"), { bmi: "1", loss: "1", acute: "0" }).band, "HIGH");
    assert.equal(scoreInstrument(get("MUST"), { bmi: "0", loss: "0", acute: "0" }).band, "LOW");
    const p = scoreInstrument(get("PSFS"), { activities: [{ name: "Stairs", rating: 3 }, { name: "Lifting the child", rating: 4 }, { name: "Sitting 1 hour", rating: 6 }] });
    assert.equal(p.score, 4.3);
    assert.equal(p.band, "MODERATE");
    assert.equal(scoreInstrument(get("NRS_PAIN"), { pain: 7 }).band, "SEVERE");
    assert.equal(scoreInstrument(get("NRS_PAIN"), { pain: 0 }).band, "NONE");
  });

  it("refuses invalid input: missing item, unknown item, wrong option, out-of-range number, decimals where whole numbers are required", () => {
    assert.throws(() => scoreInstrument(get("NORTON"), { physical: "4" }), { code: "INVALID_ANSWER" });
    assert.throws(() => scoreInstrument(get("NRS_PAIN"), { pain: 3, extra: 1 }), { code: "UNKNOWN_ITEM" });
    assert.throws(() => scoreInstrument(get("AVPU"), { response: "X" }), { code: "INVALID_ANSWER" });
    assert.throws(() => scoreInstrument(get("NRS_PAIN"), { pain: 11 }), { code: "INVALID_ANSWER" });
    assert.throws(() => scoreInstrument(get("NRS_PAIN"), { pain: 2.5 }), { code: "INVALID_ANSWER" });
    assert.throws(() => scoreInstrument(get("PSFS"), { activities: [] }), { code: "INVALID_ANSWER" });
    assert.throws(() => scoreInstrument(get("PSFS"), { activities: [{ name: "", rating: 3 }] }), { code: "INVALID_ANSWER" });
  });

  it("licence gate: proprietary scales are unusable until a human records the clearance; public scales always usable", () => {
    assert.equal(instrumentUsable(get("MORSE_FALL"), new Set()), false);
    assert.equal(instrumentUsable(get("MUST"), new Set()), false);
    assert.equal(instrumentUsable(get("MORSE_FALL"), new Set(["MORSE_FALL"])), true);
    assert.equal(instrumentUsable(get("NORTON"), new Set()), true);
    for (const i of INSTRUMENTS) if (i.licence === "PUBLIC") assert.ok(instrumentUsable(i, new Set()), i.code);
  });

  it("product split, self-completion only for patient-reported scales, improvement direction", () => {
    assert.deepEqual(instrumentsFor("PHYSIO").map((i) => i.code).sort(), ["MORSE_FALL", "NRS_PAIN", "PSFS"]);
    assert.ok(instrumentsFor("NURSE").some((i) => i.code === "NORTON"));
    for (const c of ["GCS", "AVPU", "NORTON", "MORSE_FALL", "MUST"]) assert.equal(get(c).selfCompletable, false, c);
    assert.equal(improvement(get("PSFS"), 3, 7.5), 4.5);
    assert.equal(improvement(get("NRS_PAIN"), 8, 3), 5);
  });
});
