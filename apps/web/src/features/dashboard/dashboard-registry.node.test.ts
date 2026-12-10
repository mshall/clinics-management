import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { defaultLayout } from "../../brand/cards/dashboard-engine";
import { dashboardRegistry, dashboardTemplate, dashboardWidgets } from "./dashboard-registry";

const types = (...capabilities: string[]) =>
  defaultLayout(dashboardRegistry, dashboardTemplate, { context: "clinic", capabilities: new Set(capabilities) }).instances.map((x) => x.typeId);

describe("clinic home dashboard registry", () => {
  it("keeps money and HR tiles away from roles without the capability", () => {
    const plain = types();
    for (const id of ["revenue", "expenses", "net", "headcount", "employees"]) assert.ok(!plain.includes(id), id);
    assert.ok(plain.includes("today-appointments"));
    assert.ok(types("money").includes("net") && !types("money").includes("headcount"));
    assert.equal(types("money", "hr").length, dashboardWidgets.length);
  });

  it("has an English and Arabic title for every tile", () => {
    for (const lang of ["en", "ar"]) {
      const catalogue = JSON.parse(readFileSync(new URL(`../../locales/${lang}.json`, import.meta.url), "utf8"));
      for (const w of dashboardWidgets) assert.equal(typeof w.titleKey.split(".").reduce((o, k) => o?.[k], catalogue), "string", `${lang} ${w.titleKey}`);
    }
  });
});
