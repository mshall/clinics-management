import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canSelfRegisterPatients } from "./patient-edit-policy";

describe("G-XP-04 web: who sees QR registration, the reception inbox and the Health Passport scan", () => {
  it("receptionist by default; Full and Edit keep it; View or a removed patients tab (user or role) take it away", () => {
    assert.equal(canSelfRegisterPatients("RECEPTIONIST"), true);
    assert.equal(canSelfRegisterPatients("receptionist", ["patients"], { patients: "write" }), true);
    assert.equal(canSelfRegisterPatients("receptionist", ["patients"], { patients: "edit" }), true);
    assert.equal(canSelfRegisterPatients("receptionist", ["patients"], { patients: "read" }), false);
    assert.equal(canSelfRegisterPatients("receptionist", ["appointments"]), false);
    assert.equal(canSelfRegisterPatients("receptionist", null, null, ["appointments", "profile"]), false);
    assert.equal(canSelfRegisterPatients("receptionist", null, null, ["patients"]), true);
  });
  it("registrars unchanged; nurse and physician stay out", () => {
    assert.equal(canSelfRegisterPatients("CLINIC_ASSISTANT"), true);
    assert.equal(canSelfRegisterPatients("nurse"), false);
    assert.equal(canSelfRegisterPatients("physician"), false);
  });
});
