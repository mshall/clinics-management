/**
 * CM08 on a real database (own organisation): flag OFF sends nothing and warns nothing; ON raises in-app notices at 60/30/7 days and on expiry to the
 * clinician and the branch managers (owner, and a branch manager of a branch the clinician works at; not a manager of another branch), once per
 * threshold; the pre-sign warning lists expired or soon-expiring licences and never blocks anything.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Profession, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { emptyAvailabilityWeek } from "../scheduling/availability-week-schema";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { LicenceExpiryService } from "./licence-expiry.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const DAY = 86_400_000;

describe("CM08 licence expiry (warn only)", () => {
  let w: World, on: LicenceExpiryService, off: LicenceExpiryService;
  let branchMgr = "", otherMgr = "", regId = "";
  const now = new Date("2027-03-01T08:00:00Z");
  const notices = (userId: string) => prisma.staffInAppNotice.findMany({ where: { tenantId: w.tenantId, userId, kind: { startsWith: "licence." } } });
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}lx`);
    await prisma.clinicianAvailabilityTemplate.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, clinicianId: w.clinician.row.id, weekJson: emptyAvailabilityWeek("Africa/Cairo") } });
    const other = await prisma.clinic.create({ data: { tenantId: w.tenantId, nameEn: "Other", nameAr: "أخرى", country: "EG", city: "Cairo", addressEn: "a", addressAr: "a", locationUrl: "https://maps.example/x", phone: "201000000099", email: `o${suffix}@x.test`, licenseNumber: "L", defaultCurrency: "EGP" } });
    const mk = async (label: string, clinicId: string) => {
      const u = await prisma.user.create({ data: { tenantId: w.tenantId, email: `${label}${suffix}@x.test`, passwordHash: "x", role: UserRole.BRANCH_MANAGER, displayName: label } });
      await prisma.clinicAdminScope.create({ data: { tenantId: w.tenantId, userId: u.id, clinicId } });
      return u.id;
    };
    branchMgr = await mk("bm", w.clinicId);
    otherMgr = await mk("om", other.id);
    regId = (await prisma.professionalRegistration.create({ data: { tenantId: w.tenantId, userId: w.clinician.row.id, profession: Profession.PHYSICIAN, registerCode: "EG_MOH_LICENCE", registrationNumber: "MOH-123456", status: "VERIFIED", expiresAt: new Date(now.getTime() + 25 * DAY) } })).id;
    on = new LicenceExpiryService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ gates: { "clinic.credential_expiry_v2": true } }))).flags);
    off = new LicenceExpiryService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ off: ["clinic.credential_expiry_v2"] }))).flags);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("flag OFF: no notice, no warning", async () => {
    await off.runDaily(now);
    assert.equal((await notices(w.clinician.row.id)).length, 0);
    assert.deepEqual(await off.signingWarnings(w.tenantId, w.clinician.row.id, new Date(now.getTime() + 30 * DAY)), { warnings: [] });
  });

  it("ON: the 30-day notice reaches the clinician, the owner and this branch's manager, not another branch's; once per threshold", async () => {
    await on.runDaily(now);
    await on.runDaily(now);
    for (const u of [w.clinician.row.id, w.admin.row.id, branchMgr]) {
      const n = await notices(u);
      assert.equal(n.length, 1, `one notice for ${u}`);
      assert.equal(n[0]!.kind, "licence.expiring");
      assert.equal((n[0]!.metadata as { threshold: number }).threshold, 30);
    }
    assert.equal((await notices(otherMgr)).length, 0, "a manager of another branch is not told");
    await on.runDaily(new Date(now.getTime() + 20 * DAY)); // 5 days left: the 7-day notice
    assert.deepEqual((await notices(w.clinician.row.id)).map((n) => (n.metadata as { threshold: number }).threshold).sort((a, b) => a - b), [7, 30]);
    await on.runDaily(new Date(now.getTime() + 26 * DAY)); // expired
    assert.ok((await notices(branchMgr)).some((n) => n.kind === "licence.expired"));
  });

  it("pre-sign warning: expired or within 7 days, last four digits only; nothing is blocked", async () => {
    assert.deepEqual(await on.signingWarnings(w.tenantId, w.clinician.row.id, now), { warnings: [] }, "25 days left: no warning");
    const soon = await on.signingWarnings(w.tenantId, w.clinician.row.id, new Date(now.getTime() + 20 * DAY));
    assert.deepEqual(soon.warnings.map((x) => [x.level, x.daysLeft, x.registrationNumberLast4]), [["WARNING", 5, "3456"]]);
    const late = await on.signingWarnings(w.tenantId, w.clinician.row.id, new Date(now.getTime() + 30 * DAY));
    assert.equal(late.warnings[0]!.level, "EXPIRED");
    assert.equal((await prisma.professionalRegistration.findUniqueOrThrow({ where: { id: regId } })).status, "VERIFIED", "nothing is changed");
  });
});
