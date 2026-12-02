import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accessModesPayload, grantFingerprint, seedAccessLevels } from "./access-level-draft";
import { canDeleteInNavTab, canMutateNavTab } from "./nav-tab-access-policy";
import { canDeleteOperation } from "./operation-delete-policy";

describe("HF Access & Permissions dropdown", () => {
  it("shows the saved level per tab, never a default; tabs without a saved grant are 'unset'", () => {
    const grant = {
      tabKeys: ["operations", "patients", "appointments", "profile"],
      tabAccessModes: { operations: "read" as const, appointments: "edit" as const },
      tabAccessLevels: { operations: "view" as const, patients: "full" as const, appointments: "edit" as const },
      accessSource: "user" as const,
    };
    assert.deepEqual(seedAccessLevels(grant, ["operations", "patients", "appointments", "profile", "expenses"]), {
      operations: "view",
      patients: "full",
      appointments: "edit",
      expenses: "unset",
    });
    // Role defaults: nothing pretends to be Full Access.
    assert.deepEqual(seedAccessLevels({ tabKeys: null, accessSource: "role" }, ["operations", "patients"]), {
      operations: "unset",
      patients: "unset",
    });
  });

  it("falls back to the stored token when an older API returns only tabAccessModes", () => {
    assert.deepEqual(seedAccessLevels({ tabKeys: ["operations", "revenue"], tabAccessModes: { operations: "read" } }, ["operations", "revenue"]), {
      operations: "view",
      revenue: "full",
    });
  });

  it("save requires an explicit level for each checked tab and maps levels to stored tokens", () => {
    assert.deepEqual(accessModesPayload(["operations", "patients", "profile"], { operations: "unset", patients: "edit" }), {
      ok: false,
      missing: ["operations"],
    });
    assert.deepEqual(accessModesPayload(["operations", "patients", "x", "profile"], { operations: "view", patients: "edit", x: "full" }), {
      ok: true,
      tabAccessModes: { operations: "read", patients: "edit", x: "write" },
    });
  });

  it("the draft re-seeds when only the levels change (fingerprint includes levels)", () => {
    const a = grantFingerprint({ tabKeys: ["operations"], tabAccessModes: { operations: "read" } });
    const b = grantFingerprint({ tabKeys: ["operations"], tabAccessModes: { operations: "edit" } });
    assert.notEqual(a, b);
  });
});

describe("HF delete level and operation delete button", () => {
  it("Edit lets you change but not delete; View neither; Full both", () => {
    const keys = ["operations"];
    assert.equal(canMutateNavTab("operations", "group_supervisor", keys, { operations: "edit" }), true);
    assert.equal(canDeleteInNavTab("operations", "group_supervisor", keys, { operations: "edit" }), false);
    assert.equal(canMutateNavTab("operations", "group_supervisor", keys, { operations: "read" }), false);
    assert.equal(canDeleteInNavTab("operations", "group_supervisor", keys, { operations: "write" }), true);
    // A non-mutate role granted the tab with Edit can now edit (same as the API's grant rule).
    assert.equal(canMutateNavTab("operations", "physician", keys, { operations: "edit" }), true);
  });

  it("operation Delete is shown for group supervisor and group admin with Full Access only", () => {
    assert.equal(canDeleteOperation("group_supervisor", null, null), true);
    assert.equal(canDeleteOperation("group_admin", null, null), true);
    assert.equal(canDeleteOperation("group_supervisor", ["operations"], { operations: "edit" }), false);
    assert.equal(canDeleteOperation("group_supervisor", ["operations"], { operations: "read" }), false);
    for (const r of ["physician", "receptionist", "call_center", "clinic_admin", "branch_manager", "clinic_assistant"] as const) {
      assert.equal(canDeleteOperation(r, null, null), false, r);
    }
    assert.equal(canDeleteOperation("clinic_admin", null, null, ["group_supervisor"]), true);
  });
});
