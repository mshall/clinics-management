import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changedProfileFields, conflictCodesOf, emitMatchEvents, planMatchEvents } from "./identity-event-hooks";
import { IdentityEventsService } from "./identity-events.service";

const cand = (patientId: string, outcome: string, score: number, reasons: Array<{ attribute: string; result: string }> = []) => ({ patientId, outcome, score, reasons }) as never;

describe("identity event planning", () => {
  it("one Matched per distinct candidate, rounded score, never the patient itself, conflicts separate", () => {
    const plan = planMatchEvents("p1", {
      candidates: [
        cand("p1", "VERIFIED_EXISTING", 1),
        cand("c1", "POSSIBLE_MATCH", 0.87654),
        cand("c1", "POSSIBLE_MATCH", 0.5),
        cand("c2", "CONFLICT", 0.7, [{ attribute: "nationalId", result: "disagree" }, { attribute: "name", result: "agree" }]),
        cand("c3", "NO_MATCH", 0.1),
      ] as never,
    });
    assert.deepEqual(plan, [
      { kind: "matched", candidatePatientId: "c1", outcome: "POSSIBLE_MATCH", score: 0.88 },
      { kind: "conflict", candidatePatientId: "c2", conflictCodes: ["NATIONAL_ID_DISAGREE"] },
    ]);
    assert.deepEqual(planMatchEvents("p1", null), []);
  });

  it("conflict codes are closed; a conflict with no disagreeing strong identifier falls back to NAME_DOB_AGREE_NO_STRONG_IDENTIFIER", () => {
    assert.deepEqual(conflictCodesOf({ reasons: [{ attribute: "dob", result: "disagree" }] } as never), []);
    const plan = planMatchEvents("p1", { candidates: [cand("c9", "CONFLICT", 0.4, [{ attribute: "dob", result: "disagree" }])] as never });
    assert.deepEqual((plan[0] as { conflictCodes: string[] }).conflictCodes, ["NAME_DOB_AGREE_NO_STRONG_IDENTIFIER"]);
  });

  it("profile changes list field names only, and only fields whose value differs", () => {
    const names = changedProfileFields({ firstNameEn: "Mona", phone: "+201000000000", email: undefined, dob: "1990-01-01", isVip: false }, { firstNameEn: "Mona", phone: "+201111111111", dob: new Date("1990-01-01"), isVip: true });
    assert.deepEqual(names, ["phone", "isVip"]);
  });
});

describe("identity events end to end with fakes", () => {
  const mk = (on: boolean) => {
    const audits: Array<Record<string, any>> = [];
    const enq: Array<Record<string, any>> = [];
    if (on) process.env.PATIENT_IDENTITY_EVENTS_OUTBOX = "on"; else delete process.env.PATIENT_IDENTITY_EVENTS_OUTBOX;
    const svc = new IdentityEventsService({ recordEvent: async (a: any) => { audits.push(a); } } as any, { enqueueEvent: async (i: any) => { enq.push(i); return `ob${enq.length}`; } } as any);
    return { svc, audits, enq };
  };
  const res = { candidates: [cand("c1", "POSSIBLE_MATCH", 0.9), cand("c2", "CONFLICT", 0.6, [{ attribute: "nationalId", result: "disagree" }])] as never };

  it("writes the audit copy always, and the outbox rows only when the flag is on", async () => {
    try {
      const off = mk(false);
      await emitMatchEvents(off.svc, { tenantId: "t1" }, "p1", res);
      assert.equal(off.audits.length, 2);
      assert.equal(off.enq.length, 0);
      const on = mk(true);
      await emitMatchEvents(on.svc, { tenantId: "t1" }, "p1", res);
      assert.equal(on.audits.length, 2);
      assert.deepEqual(on.enq.map((e) => e.type), ["PatientIdentityMatched", "PatientIdentityConflictDetected"]);
      assert.ok(on.enq.every((e) => e.aggregateType === "PatientIdentity" && e.aggregateId === "p1"));
    } finally { delete process.env.PATIENT_IDENTITY_EVENTS_OUTBOX; }
  });

  it("every new event type is PII-free (ids, codes, field names, rounded score) and consent uses the PatientConsent aggregate", async () => {
    try {
      const { svc, audits, enq } = mk(true);
      const c = { tenantId: "t1", resourceId: "x" };
      await svc.emit("PatientIdentityMerged", c, { survivorPatientId: "p1", mergedPatientId: "p2", mergeId: "m1" });
      await svc.emit("PatientProfileUpdated", c, { patientId: "p1", changedFields: ["phone", "email"] });
      await svc.emit("PatientRelationshipCreated", c, { patientId: "p1", relatedPersonId: "p3", relationshipType: "PARENT" });
      await svc.emit("PatientConsentGranted", { tenantId: "t1", resourceId: "sub1" }, { patientId: "p1", consentId: "sub1", purposeCode: "REGISTRATION_NOTICE", scopeCode: "REGISTRATION" });
      assert.equal(audits.length, 4);
      assert.equal(enq.length, 4);
      assert.equal(enq[3].aggregateType, "PatientConsent");
      const json = JSON.stringify(enq.map((e) => e.payload));
      assert.ok(!/nationalId|phone":"|"email":"|name":/i.test(json.replace('"phone","email"', "")));
    } finally { delete process.env.PATIENT_IDENTITY_EVENTS_OUTBOX; }
  });

  it("a throwing audit or outbox never reaches the caller", async () => {
    const svc = new IdentityEventsService({ recordEvent: async () => { throw new Error("boom"); } } as any, { enqueueEvent: async () => { throw new Error("boom"); } } as any);
    await emitMatchEvents(svc, { tenantId: "t1" }, "p1", res);
    await svc.emit("PatientProfileUpdated", { tenantId: "t1", resourceId: "p1" }, { patientId: "p1", changedFields: ["phone"] });
  });
});
