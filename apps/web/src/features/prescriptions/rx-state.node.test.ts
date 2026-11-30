import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cancelBody, cancelFormValid, rxCanAct, rxPanelState, RX_CANCEL_REASON_CODES, type RxStateDto } from "./rx-state";

const v = (version: number, status: "ISSUED" | "SUPERSEDED" | "CANCELLED") => ({ version, status, issuedAt: "2026-11-30T10:00:00Z", supersededAt: null, cancelledAt: null, cancelReason: null });
const st = (versions: ReturnType<typeof v>[], extra: Partial<RxStateDto> = {}): RxStateDto => ({ awaitingResign: false, sentToPharmacy: false, versions, ...extra });

describe("rx panel state", () => {
  it("no snapshot is NONE; latest version decides", () => {
    assert.equal(rxPanelState(undefined), "NONE");
    assert.equal(rxPanelState(st([])), "NONE");
    assert.equal(rxPanelState(st([v(1, "ISSUED")])), "ISSUED");
    assert.equal(rxPanelState(st([v(2, "ISSUED"), v(1, "SUPERSEDED")])), "ISSUED");
    assert.equal(rxPanelState(st([v(2, "CANCELLED"), v(1, "SUPERSEDED")])), "CANCELLED");
  });
  it("amended and waiting for a re-sign is SUPERSEDED even before the snapshot flag lands", () => {
    assert.equal(rxPanelState(st([v(1, "SUPERSEDED")], { awaitingResign: true })), "SUPERSEDED");
    assert.equal(rxPanelState(st([v(1, "ISSUED")], { awaitingResign: true })), "SUPERSEDED");
  });
  it("only an issued prescription can be acted on", () => {
    assert.equal(rxCanAct("ISSUED"), true);
    assert.equal(rxCanAct("SUPERSEDED"), false);
    assert.equal(rxCanAct("CANCELLED"), false);
  });
});

describe("cancel form", () => {
  it("needs a code and 3 to 500 trimmed characters", () => {
    assert.equal(cancelFormValid(null, "long enough"), false);
    assert.equal(cancelFormValid("OTHER", "  ab  "), false);
    assert.equal(cancelFormValid("OTHER", "abc"), true);
    assert.equal(cancelFormValid("SAFETY", "x".repeat(501)), false);
  });
  it("body trims and carries the closed code; the code list matches the API", () => {
    assert.deepEqual(cancelBody("ISSUED_IN_ERROR", "  wrong patient "), { reason: "wrong patient", reasonCode: "ISSUED_IN_ERROR" });
    assert.deepEqual([...RX_CANCEL_REASON_CODES], ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "SAFETY", "OTHER"]);
  });
});
