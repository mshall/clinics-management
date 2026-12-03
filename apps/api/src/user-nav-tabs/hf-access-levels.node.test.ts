import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accessLevelFromMode,
  modeAllowsDelete,
  modeAllowsMutate,
  modeFromAccessLevel,
  parseTabAccessModes,
  sanitizeTabAccessModes,
  tabAccessLevelsForGrant,
  tabAccessModeForTab,
} from "./nav-tab-access-modes";

describe("HF three access levels (Full / Edit / View)", () => {
  it("legacy tokens keep their meaning: read = View, write = Full; edit is the new middle level", () => {
    assert.equal(accessLevelFromMode("read"), "view");
    assert.equal(accessLevelFromMode("write"), "full");
    assert.equal(accessLevelFromMode("edit"), "edit");
    assert.equal(modeFromAccessLevel("view"), "read");
    assert.equal(modeFromAccessLevel("edit"), "edit");
    assert.equal(modeFromAccessLevel("full"), "write");
  });

  it("parses stored tokens and admin level names, drops unknown values and tabs", () => {
    assert.deepEqual(parseTabAccessModes({ operations: "edit", patients: "view", expenses: "FULL", appointments: "x", bogus: "read" }), {
      operations: "edit",
      patients: "read",
      expenses: "write",
    });
  });

  it("only Full deletes; Edit and Full mutate; View does neither", () => {
    assert.equal(modeAllowsDelete("write"), true);
    assert.equal(modeAllowsDelete("edit"), false);
    assert.equal(modeAllowsDelete("read"), false);
    assert.equal(modeAllowsMutate("edit"), true);
    assert.equal(modeAllowsMutate("read"), false);
  });

  it("sanitize keeps edit (it used to be coerced to write) and still returns null when everything is Full", () => {
    assert.deepEqual(sanitizeTabAccessModes(["operations", "patients"], { operations: "edit", patients: "full" }), {
      operations: "edit",
      patients: "write",
    });
    assert.equal(sanitizeTabAccessModes(["operations"], { operations: "full" }), null);
  });

  it("levels for a saved grant: missing mode means Full (what the API enforces); no grant means null (role defaults)", () => {
    assert.deepEqual(tabAccessLevelsForGrant(["operations", "patients", "profile"], { operations: "read" }), {
      operations: "view",
      patients: "full",
    });
    assert.equal(tabAccessLevelsForGrant(null, null), null);
    assert.equal(tabAccessModeForTab({ operations: "edit" }, "operations"), "edit");
  });
});
