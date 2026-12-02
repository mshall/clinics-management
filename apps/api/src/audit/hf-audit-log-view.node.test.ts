import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUDIT_CLINICAL_MASK,
  AUDIT_SECRET_MASK,
  auditActionTypeWhere,
  auditClient,
  auditFieldChanges,
  auditOutcome,
  maskAuditMetadata,
} from "./audit-log-view";
import { hasExplicitAudit } from "./audit.service";

describe("HF admin audit view", () => {
  it("masks secrets and clinical or personal free text, keeps ordinary fields, never mutates the input", () => {
    const raw = {
      method: "PATCH",
      body: {
        password: "hunter2",
        apiKey: "sk_live_x",
        comments: "HIV positive",
        diagnosisNotes: "cancer",
        firstNameEn: "Ahmed",
        phone: "+20100",
        status: "BOOKED",
        nested: { token: "abc", amount: 10 },
      },
    };
    const copy = JSON.parse(JSON.stringify(raw));
    const m = maskAuditMetadata(raw)!;
    const body = m.body as Record<string, unknown>;
    assert.equal(body.password, AUDIT_SECRET_MASK);
    assert.equal(body.apiKey, AUDIT_SECRET_MASK);
    assert.equal(body.comments, AUDIT_CLINICAL_MASK);
    assert.equal(body.diagnosisNotes, AUDIT_CLINICAL_MASK);
    assert.equal(body.firstNameEn, AUDIT_CLINICAL_MASK);
    assert.equal(body.phone, AUDIT_CLINICAL_MASK);
    assert.equal(body.status, "BOOKED");
    assert.deepEqual(body.nested, { token: AUDIT_SECRET_MASK, amount: 10 });
    const s = JSON.stringify(m);
    for (const leak of ["hunter2", "sk_live_x", "HIV", "cancer", "Ahmed", "+20100", "abc"]) assert.ok(!s.includes(leak), leak);
    assert.deepEqual(raw, copy);
  });

  it("before/after snapshots become field changes; a body becomes after-only changes", () => {
    assert.deepEqual(auditFieldChanges({ before: { status: "BOOKED", paidAmount: "0" }, after: null }), [
      { field: "status", before: "BOOKED", after: null },
      { field: "paidAmount", before: "0", after: null },
    ]);
    assert.deepEqual(
      auditFieldChanges({ before: { source: "role", accessLevels: null }, after: { source: "user", accessLevels: { operations: "view" } } }),
      [
        { field: "source", before: "role", after: "user" },
        { field: "accessLevels", before: null, after: { operations: "view" } },
      ],
    );
    assert.deepEqual(auditFieldChanges({ body: { status: "CANCELLED" } }), [{ field: "status", before: null, after: "CANCELLED" }]);
    assert.deepEqual(auditFieldChanges(null), []);
  });

  it("outcome defaults to SUCCESS; DENIED is kept; client fingerprint is read when present", () => {
    assert.equal(auditOutcome({}), "SUCCESS");
    assert.equal(auditOutcome({ outcome: "denied" }), "DENIED");
    assert.deepEqual(auditClient({ client: { userAgent: "UA", ipHash: "h" } }), { userAgent: "UA", ipHash: "h" });
    assert.equal(auditClient({}), null);
  });

  it("action-type filters map to Prisma conditions", () => {
    assert.deepEqual(auditActionTypeWhere("denied"), { action: { endsWith: "_DENIED" } });
    assert.ok(JSON.stringify(auditActionTypeWhere("delete")).includes("DELETE_"));
    assert.ok(JSON.stringify(auditActionTypeWhere("permission")).includes("USER_ACCESS_LEVELS_CHANGED"));
    assert.equal(auditActionTypeWhere(""), null);
    assert.equal(auditActionTypeWhere("nonsense"), null);
  });

  it("routes with their own audit row are skipped by the generic HTTP recorder (no duplicates)", () => {
    assert.equal(hasExplicitAudit("DELETE", "operations/abc123"), true);
    assert.equal(hasExplicitAudit("PUT", "user-nav-tabs/abc123"), true);
    assert.equal(hasExplicitAudit("DELETE", "operations/abc123/documents/d1"), false);
    assert.equal(hasExplicitAudit("PATCH", "operations/abc123"), false);
  });
});
