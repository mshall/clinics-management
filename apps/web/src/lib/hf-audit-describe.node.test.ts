import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AdminAuditLogItemDto } from "./api-types";
import { auditSentence, auditVerb, describeUserAgent, expandAuditChanges, formatAuditValue } from "./audit-describe";

const t = (_key: string, fallback: string, opts?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? ""));

const row = (over: Partial<AdminAuditLogItemDto>): AdminAuditLogItemDto => ({
  id: "1",
  action: "DELETE_OPERATION",
  resource: "Operation",
  resourceId: "op1",
  patientId: null,
  patientMrn: null,
  clinicId: null,
  createdAt: "2026-12-02T10:00:00.000Z",
  actorDisplayName: "Sara",
  actorEmail: "s@example.com",
  actorRole: "GROUP_SUPERVISOR",
  metadata: null,
  ...over,
});

describe("HF audit plain language", () => {
  it("classifies actions", () => {
    assert.equal(auditVerb("DELETE_OPERATION"), "delete");
    assert.equal(auditVerb("USER_ACCESS_LEVELS_CHANGED"), "permission");
    assert.equal(auditVerb("DELETE_OPERATION_DENIED"), "denied");
    assert.equal(auditVerb("CREATE_PATIENT"), "create");
    assert.equal(auditVerb("LOGIN"), "login");
  });

  it("writes one sentence per row", () => {
    assert.equal(auditSentence(row({}), t), "Sara deleted an operation.");
    assert.equal(
      auditSentence(row({ action: "DELETE_OPERATION_DENIED", outcome: "DENIED" }), t),
      "Sara tried to delete an operation; the system refused (no permission).",
    );
    assert.equal(
      auditSentence(row({ action: "USER_ACCESS_LEVELS_CHANGED", resource: "UserNavTab", actorDisplayName: null }), t),
      "s@example.com changed a user's access levels.",
    );
  });

  it("expands an access-levels change per module with readable labels", () => {
    const rows = expandAuditChanges([
      { field: "source", before: "role", after: "user" },
      { field: "accessLevels", before: { operations: "full" }, after: { operations: "view", patients: "edit" } },
    ]);
    assert.deepEqual(
      rows.map((r) => r.field),
      ["source", "accessLevels.operations", "accessLevels.patients"],
    );
    assert.equal(formatAuditValue("accessLevels.operations", "view", t), "View Access (View only)");
    assert.equal(formatAuditValue("accessLevels.patients", null, t), "(none)");
    assert.equal(formatAuditValue("source", "role", t), "Role defaults");
  });

  it("describes the device from the user agent", () => {
    assert.equal(
      describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"),
      "Chrome · Windows",
    );
    assert.equal(describeUserAgent(null), null);
  });
});
