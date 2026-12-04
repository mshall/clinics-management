import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const SRC = join(import.meta.dirname, "..", "..");
const EN = JSON.parse(readFileSync(join(SRC, "locales/en.json"), "utf8")) as Record<string, unknown>;
const AR = JSON.parse(readFileSync(join(SRC, "locales/ar.json"), "utf8")) as Record<string, unknown>;
const get = (obj: unknown, path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
const files = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".tsx") || (f.endsWith(".ts") && !f.endsWith(".test.ts"))).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");

/** Wave 2: every static physio.*, wc.* and nurse.wc.* key exists in both languages, with Arabic text in ar.json; dynamic families are complete. */
describe("wave 2 Physio and shared i18n", () => {
  const code = files(import.meta.dirname) + files(join(SRC, "features/wc-shared")) + files(join(SRC, "features/nurse")) + readFileSync(join(SRC, "components/app-nav-links.tsx"), "utf8");
  const keys = [...new Set([...code.matchAll(/\bt\(\s*["'`]((?:physio|wc|nurse\.wc)\.[A-Za-z0-9_.]+)["'`]/g)].map((m) => m[1]!))];

  it("finds the keys", () => assert.ok(keys.length > 150, String(keys.length)));

  it("every static key exists in en.json and ar.json, and the Arabic is Arabic", () => {
    const missing = keys.filter((k) => typeof get(EN, k) !== "string" || typeof get(AR, k) !== "string");
    assert.deepEqual(missing, []);
    const notArabic = keys.filter((k) => !/[؀-ۿ]/.test(String(get(AR, k))) && !["physio.public.switchLang"].includes(k) && !/^\{\{[^}]+\}\}$/.test(String(get(AR, k))));
    assert.deepEqual(notArabic, []);
  });

  it("dynamic families are complete in both languages", () => {
    const families: Record<string, string[]> = {
      "nurse.wc.incidents.categories": ["FALL", "MEDICATION_ERROR", "NEAR_MISS", "PRESSURE_INJURY", "EQUIPMENT", "VIOLENCE", "OTHER"],
      "nurse.wc.incidents.harms": ["NONE", "MINOR", "MODERATE", "SEVERE", "DEATH"],
      "nurse.wc.incidents.status": ["OPEN", "UNDER_REVIEW", "CLOSED"],
      "nurse.wc.amend.fields": ["assessment", "intervention", "evaluation", "freeText", "medicationFreeText", "checklist"],
      "nurse.wc.wounds.kinds": ["PRESSURE_INJURY", "DIABETIC_FOOT", "VENOUS", "ARTERIAL", "SURGICAL", "TRAUMATIC", "BURN", "OTHER"],
      "nurse.wc.wounds.stages": ["STAGE_1", "STAGE_2", "STAGE_3", "STAGE_4", "UNSTAGEABLE", "DEEP_TISSUE"],
      "nurse.wc.wounds.exudates": ["NONE", "LOW", "MODERATE", "HIGH"],
      "nurse.wc.wounds.status": ["OPEN", "HEALED", "CLOSED"],
      "nurse.wc.wounds.trend": ["SMALLER", "LARGER", "UNCHANGED"],
      "physio.planStatus": ["ACTIVE", "DISCHARGED"],
      "physio.body.view": ["FRONT", "BACK"],
      "physio.body.side": ["LEFT", "RIGHT", "CENTRE"],
      "physio.body.kind": ["PAIN", "RADIATING", "NUMBNESS", "STIFFNESS"],
      "physio.body.region": ["HEAD", "NECK", "SHOULDER", "UPPER_ARM", "ELBOW", "FOREARM", "WRIST_HAND", "UPPER_BACK", "LOWER_BACK", "CHEST", "ABDOMEN", "HIP", "BUTTOCK", "THIGH", "KNEE", "LOWER_LEG", "ANKLE_FOOT"],
      "physio.groups.booked": ["BOOKED", "WAITLISTED"],
      "nurse.nav": ["wounds", "incidents", "shiftOffers", "checklists"],
      "nurse.wc.verify.by": ["PATIENT", "FAMILY"],
      "nurse.wc.checklist.status": ["DRAFT", "PUBLISHED", "RETIRED"],
      "nurse.wc.offers.status": ["OPEN", "ACCEPTED", "CANCELLED", "EXPIRED"],
    };
    const missing: string[] = [];
    for (const [base, ks] of Object.entries(families)) for (const k of ks) for (const [n, d] of [["en", EN], ["ar", AR]] as const) if (typeof get(d, `${base}.${k}`) !== "string") missing.push(`${n}:${base}.${k}`);
    assert.deepEqual(missing, []);
  });
});
