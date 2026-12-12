import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { assertDoctor, assertNonHumanActor, assertPrescribingDoctor, erxDoctorSigningEnabled, erxLifecycleV2Enabled, type RxPrincipal } from "./rx-actor";
import { rxSigningStatusFromSessions } from "./rx-doctor-signing.service";
import { snapshotValidityExpired } from "./rx-snapshot";

const user = (role: UserRole, o: Partial<JwtUser> = {}): JwtUser => ({ userId: "u1", tenantId: "t1", email: "x@example.test", role, ...o });
const as = (u: JwtUser): RxPrincipal => ({ kind: "USER", user: u });
const H = "a".repeat(64);

describe("WP2 actor guard", () => {
  it("only the prescribing PHYSICIAN of the visit passes", () => {
    assert.equal(assertPrescribingDoctor(as(user(UserRole.PHYSICIAN)), { tenantId: "t1", prescriberUserId: "u1" }).userId, "u1");
    assert.equal(assertPrescribingDoctor(as(user(UserRole.NURSE, { additionalRoles: [UserRole.PHYSICIAN] })), { tenantId: "t1", prescriberUserId: "u1" }).userId, "u1");
  });
  it("AI, jobs, services, ops, policy and provider principals are refused for a human act", () => {
    for (const kind of ["AI", "JOB", "SERVICE", "OPS", "POLICY", "SIGNING_PROVIDER"] as const) {
      assert.throws(() => assertPrescribingDoctor({ kind }, { tenantId: "t1", prescriberUserId: "u1" }), ForbiddenException, kind);
      assert.throws(() => assertDoctor({ kind }, "t1"), ForbiddenException, kind);
    }
  });
  it("administrators, owners, nurses, a different doctor and another tenant are refused", () => {
    for (const r of [UserRole.CLINIC_ADMIN, UserRole.GROUP_ADMIN, UserRole.PLATFORM_SUPER_ADMIN, UserRole.BRANCH_MANAGER, UserRole.NURSE, UserRole.RECEPTIONIST]) {
      assert.throws(() => assertPrescribingDoctor(as(user(r, { isTenantOwner: true })), { tenantId: "t1", prescriberUserId: "u1" }), ForbiddenException, r);
    }
    assert.throws(() => assertPrescribingDoctor(as(user(UserRole.PHYSICIAN)), { tenantId: "t1", prescriberUserId: "other" }), ForbiddenException);
    assert.throws(() => assertPrescribingDoctor(as(user(UserRole.PHYSICIAN, { tenantId: "t2" })), { tenantId: "t1", prescriberUserId: "u1" }), ForbiddenException);
  });
  it("non-human gate lets only the named kinds through and never a human", () => {
    assertNonHumanActor({ kind: "SIGNING_PROVIDER" }, ["SIGNING_PROVIDER"]);
    assert.throws(() => assertNonHumanActor({ kind: "AI" }, ["SIGNING_PROVIDER", "JOB"]), ForbiddenException);
    assert.throws(() => assertNonHumanActor(as(user(UserRole.PHYSICIAN)), ["SIGNING_PROVIDER"]), ForbiddenException);
  });
  it("flags are OFF unless set", () => {
    assert.equal(erxDoctorSigningEnabled({}), false);
    assert.equal(erxLifecycleV2Enabled({}), false);
    assert.equal(erxDoctorSigningEnabled({ ERX_DOCTOR_SIGNING: "maybe" }), false);
    assert.equal(erxDoctorSigningEnabled({ ERX_DOCTOR_SIGNING: "on" }), true);
    assert.equal(erxLifecycleV2Enabled({ ERX_LIFECYCLE_V2: "1" }), true);
  });
});

describe("signing stage derived from sessions (shared erx-core machine)", () => {
  const s = (id: string, status: string) => ({ id, status, documentSha256: H });
  it("no session, an unauthorised session: not yet pending", () => {
    assert.equal(rxSigningStatusFromSessions([]), "DRAFT");
    assert.equal(rxSigningStatusFromSessions([s("a", "OPEN")]), "READY_FOR_SIGNATURE");
  });
  it("awaiting provider and a lost response stay SIGNATURE_PENDING (never SIGNED)", () => {
    assert.equal(rxSigningStatusFromSessions([s("a", "AWAITING_PROVIDER")]), "SIGNATURE_PENDING");
    assert.equal(rxSigningStatusFromSessions([s("a", "UNKNOWN_OUTCOME")]), "SIGNATURE_PENDING");
  });
  it("failed, expired and cancelled are SIGNATURE_FAILED; a retry after failure is pending again; only CONFIRMED is SIGNED", () => {
    for (const st of ["FAILED", "EXPIRED", "CANCELLED"]) assert.equal(rxSigningStatusFromSessions([s("a", st)]), "SIGNATURE_FAILED", st);
    assert.equal(rxSigningStatusFromSessions([s("a", "FAILED"), s("b", "AWAITING_PROVIDER")]), "SIGNATURE_PENDING");
    assert.equal(rxSigningStatusFromSessions([s("a", "FAILED"), s("b", "CONFIRMED")]), "SIGNED");
    assert.equal(rxSigningStatusFromSessions([s("a", "CONFIRMED"), s("b", "FAILED")]), "SIGNED", "a confirmed signature is immutable");
  });
});

describe("snapshotValidityExpired", () => {
  const row = (validUntil?: string) => ({ canonicalJson: JSON.stringify({ items: [], ...(validUntil ? { validity: { days: 14, validUntil } } : {}) }) });
  it("compares the Rx window to now; legacy has no window; garbage fails closed", () => {
    assert.equal(snapshotValidityExpired(row("2030-01-01T00:00:00.000Z"), new Date("2029-01-01")), false);
    assert.equal(snapshotValidityExpired(row("2030-01-01T00:00:00.000Z"), new Date("2030-01-01T00:00:00.000Z")), true);
    assert.equal(snapshotValidityExpired(row(), new Date()), false);
    assert.equal(snapshotValidityExpired({ canonicalJson: "{" }, new Date()), true);
  });
});
