import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AuditService } from "../audit/audit.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { NidVerificationService } from "./nid-verification.service";
import { ClinicProviderHost } from "./provider-host.service";

/** E10 national-id check on Postgres with the shared provider host, FIXTURE_TESTED only (simulated). Advisory: never throws, number never stored. */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const svc = new NidVerificationService(new ClinicProviderHost(p), new AuditService(p));
const NID = "29001010101015";

describe("E10 national-id check at registration", () => {
  let tenantId: string; let patientId: string;
  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    tenantId = (await prisma.tenant.create({ data: { name: `E10 ${Date.now()}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E10-${Date.now()}`, firstNameEn: "N", lastNameEn: "Id", gender: "M", phone: "+201088810001" } })).id;
  });
  after(async () => { delete process.env.PROVIDER_NID_ENABLED; await prisma.$disconnect(); });

  it("flag OFF: returns null, calls no provider, writes nothing", async () => {
    delete process.env.PROVIDER_NID_ENABLED;
    assert.equal(await svc.checkAtRegistration(tenantId, patientId, null, NID), null);
    assert.equal(Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("select count(*) n from provider_audit where org_id=$1", tenantId))[0].n), 0);
    assert.equal(await prisma.auditLog.count({ where: { tenantId, action: "PATIENT_NID_CHECKED" } }), 0);
  });

  it("flag ON: result is stamped SIMULATED, audited without the number, malformed numbers are INVALID_FORMAT before any vendor call", async () => {
    process.env.PROVIDER_NID_ENABLED = "true";
    const ok = await svc.checkAtRegistration(tenantId, patientId, null, NID);
    assert.ok(ok);
    assert.equal(ok!.provenance, "SIMULATED");
    const bad = await svc.checkAtRegistration(tenantId, `${patientId}-b`, null, "123");
    assert.equal(bad?.result, "INVALID_FORMAT");
    const rows = await prisma.auditLog.findMany({ where: { tenantId, action: "PATIENT_NID_CHECKED" } });
    assert.equal(rows.length, 2);
    const blob = JSON.stringify(rows) + JSON.stringify(await prisma.$queryRawUnsafe("select * from provider_audit where org_id=$1", tenantId), (_k, v) => (typeof v === "bigint" ? String(v) : v));
    assert.ok(!blob.includes(NID), "the national id must never be written to an audit row");
  });

  it("G-P1-02: only a LIVE partner MATCH publishes PatientIdentityVerified; a SIMULATED match never does", async () => {
    process.env.PROVIDER_NID_ENABLED = "true";
    const emitted: { type: string; payload: Record<string, unknown> }[] = [];
    const events = { emit: async (type: string, _ctx: unknown, payload: Record<string, unknown>) => { emitted.push({ type, payload }); } };
    const fake = (provenance: string, result: string) => ({ enabled: () => true, host: { call: async () => ({ value: { result }, provenance, adapterId: "fake" }) } }) as unknown as ClinicProviderHost;
    await new NidVerificationService(fake("SIMULATED", "MATCH"), new AuditService(p), events as never).checkAtRegistration(tenantId, patientId, null, NID);
    await new NidVerificationService(fake("SANDBOX", "MATCH"), new AuditService(p), events as never).checkAtRegistration(tenantId, patientId, null, NID);
    await new NidVerificationService(fake("LIVE", "NO_MATCH"), new AuditService(p), events as never).checkAtRegistration(tenantId, patientId, null, NID);
    assert.equal(emitted.length, 0);
    await new NidVerificationService(fake("LIVE", "MATCH"), new AuditService(p), events as never).checkAtRegistration(tenantId, patientId, "actor", NID);
    assert.deepEqual(emitted, [{ type: "PatientIdentityVerified", payload: { patientId, method: "NATIONAL_ID_PARTNER_CHECK", identityLevel: "L2" } }]);
    assert.ok(!JSON.stringify(emitted).includes(NID));
  });

  it("a provider failure never throws", async () => {
    process.env.PROVIDER_NID_ENABLED = "true";
    const broken = new NidVerificationService({ enabled: () => true, host: { call: async () => { throw new Error("down"); } } } as unknown as ClinicProviderHost, new AuditService(p));
    assert.equal(await broken.checkAtRegistration(tenantId, patientId, null, NID), null);
  });
});
