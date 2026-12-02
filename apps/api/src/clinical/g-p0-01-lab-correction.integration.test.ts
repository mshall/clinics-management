/**
 * G-P0-01 (traceability gap list): a corrected lab report reaches the ordering Clinic.
 *
 * Real Postgres (DATABASE_URL from the environment; private database). Follows Kiorly Lab's real payloads: every report version has its own
 * reportId (the version row id), `orderId` is the lab's order id, LabReportCorrected carries ids and the version only.
 * Asserts: release v1 -> correction v2 (both delivery orders) -> v1 SUPERSEDED (kept, marked, values out of trends), v2 active, order
 * RESULTS_READY, the ordering clinician notified once (LAB_REPORT_CORRECTED), an audit row that names the encounter; idempotent; a late v1
 * is stored superseded; a late structured push for a superseded version is ignored; revoking v2 does not resurrect v1; unknown order, foreign
 * clinic and version < 2 are refused; the inbound DTO accepts the new type.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { Gender, UserRole, VerificationStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { RecordShareService } from "../marketplace/record-share.service";
import { MobilePushService } from "../mobile/mobile-push.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { LabInboundEventDto } from "./lab-orders.dto";
import { LabOrdersService } from "./lab-orders.service";
import { LabResultsService } from "./lab-results.service";

const stamp = Date.now();
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const audit = new AuditService(p);
const orders = new LabOrdersService(p, audit, new RecordShareService(p), new OutboxEventService(p));
const results = new LabResultsService(p, audit, new RecordShareService(p), new OutboxEventService(p), new MobilePushService(p));

describe("G-P0-01 LabReportCorrected reaches the ordering Clinic", () => {
  let tenantId = "";
  let clinicId = "";
  let patientId = "";
  let doc: JwtUser;
  let docId = "";
  let n = 0;

  const newOrder = async () => {
    const k = ++n;
    const o = await orders.createDraft(tenantId, doc, { clinicId, patientId, tests: [{ nameEn: `Glucose fasting ${k}` }] } as never);
    await orders.issue(tenantId, doc, o.id);
    const labRef = `lab_ord_gp001_${stamp}_${k}`;
    await results.handleInbound({ type: "LabOrderStatusChanged", data: { orderId: labRef, sourceRef: o.id, source: "KIORLY_CLINIC", previousStatus: "AWAITING_COLLECTION", nextStatus: "COLLECTED" } });
    return { id: o.id, labRef };
  };
  const released = (labRef: string, reportId: string, v: number) =>
    results.handleInbound({ type: "LabResultReleased", data: { reportId, orderId: labRef, labId: "lab_01", patientRef: patientId, reportVersion: v, signedAt: "2027-02-10T12:00:00.000Z", secureLink: `https://lab.example/r/${reportId}`, channels: ["CLINIC"] } });
  const corrected = (labRef: string, reportId: string, v: number, extra: Record<string, unknown> = {}) =>
    results.handleInbound({ type: "LabReportCorrected", eventId: `evt_labcorr_${reportId}`, data: { reportId, orderId: labRef, reportVersion: v, ...extra } });
  const structured = (labRef: string, reportId: string, v: number, value: number) =>
    results.handleInbound({ type: "LabStructuredResultsShared", data: { reportId, orderId: labRef, reportVersion: v, patientRef: patientId, consentToken: "ct", performingLab: { labId: "lab_01", name: "Synthetic Lab" }, collectedAt: "2027-02-10T08:00:00.000Z", releasedAt: "2027-02-10T12:00:00.000Z", items: [{ testCode: "GLU", loincNum: "2345-7", analyteName: "Glucose", valueType: "NUMERIC", value, unit: "mg/dL", method: "Hexokinase" }] } });
  const imports = (orderId: string) => prisma.labResultImport.findMany({ where: { tenantId, orderId }, orderBy: { reportVersion: "asc" }, include: { values: true } });
  const pushes = () => prisma.mobilePush.count({ where: { tenantId, templateId: "LAB_REPORT_CORRECTED" } });

  before(async () => {
    await prisma.$connect();
    const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    tenantId = (await prisma.tenant.create({ data: { name: `GP001 ${stamp}`, marketId: market.id, deploymentCell: "frankfurt", baseCurrency: "EGP" } })).id;
    clinicId = (await prisma.clinic.create({ data: { tenantId, nameEn: "GP001 Clinic", nameAr: "عيادة", addressEn: "x", addressAr: "ا", country: "EG", city: "Cairo", locationUrl: "https://maps.example/x", timezone: "Africa/Cairo", phone: `2011${stamp % 10000000}`, email: `gp001.${stamp}@example.com`, licenseNumber: `EG-GP001-${stamp}`, defaultCurrency: "EGP" } })).id;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `GP001-${stamp}`, firstNameEn: "Synthetic", lastNameEn: "Correction", gender: Gender.F, phone: `2015${String(stamp).slice(-8)}`, homeBranchId: clinicId } })).id;
    const d = await prisma.user.create({ data: { tenantId, email: `gp001-${stamp}@example.test`, passwordHash: "x", displayName: "Dr Synthetic", role: UserRole.PHYSICIAN, profession: "PHYSICIAN" } });
    docId = d.id;
    doc = { userId: d.id, tenantId, role: d.role, email: d.email } as JwtUser;
    await prisma.clinicianVerification.create({ data: { userId: d.id, tenantId, status: VerificationStatus.VERIFIED, verifiedProfession: "PHYSICIAN", nextReverifyAt: new Date(Date.now() + 86_400_000 * 90), verifiedAt: new Date(), syndicateNumber: `SYN-GP001-${stamp}` } });
    await prisma.patientRecordShareConsent.create({ data: { tenantId, patientId, scope: "LAB_RESULTS", granted: true, source: "test" } });
  });
  after(async () => {
    await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" DISABLE TRIGGER "LabOrderSnapshot_immutable"`).catch(() => undefined);
    for (const m of ["mobilePush", "labInboundEvent", "labResultValue", "labResultImport", "labOrderVerificationToken", "labOrderSnapshot", "outboxEvent", "auditLog", "patientRecordShareConsent"] as const) {
      await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tenantId } }).catch(() => undefined);
    }
    await prisma.clinicalOrderItem.deleteMany({ where: { order: { tenantId } } }).catch(() => undefined);
    for (const m of ["clinicalOrder", "patient", "clinicianVerification", "user", "clinic"] as const) await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tenantId } }).catch(() => undefined);
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" ENABLE TRIGGER "LabOrderSnapshot_immutable"`).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("the signed inbound endpoint's DTO accepts LabReportCorrected", () => {
    const dto = plainToInstance(LabInboundEventDto, { type: "LabReportCorrected", data: { reportId: "r", orderId: "o", reportVersion: 2 } });
    assert.deepEqual(validateSync(dto), []);
  });

  it("release v1, then correction v2 and its release: v1 superseded and out of trends, v2 active, clinician told once, encounter audited, idempotent", async () => {
    const o = await newOrder();
    assert.equal((await released(o.labRef, "rv1", 1)).applied, true);
    await structured(o.labRef, "rv1", 1, 180);
    const before = await pushes();
    assert.deepEqual(await corrected(o.labRef, "rv2", 2), { applied: true, type: "LabReportCorrected" });
    assert.equal((await released(o.labRef, "rv2", 2)).applied, true);
    await structured(o.labRef, "rv2", 2, 95);
    const [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.reportId, v1!.status, v1!.supersededByVersion], ["rv1", "SUPERSEDED", 2]);
    assert.ok(v1!.supersededAt, "superseded time kept");
    assert.ok(v1!.values.length === 1 && v1!.values.every((v) => v.withdrawn), "v1 values kept but withdrawn");
    assert.deepEqual([v2!.reportId, v2!.status, v2!.secureLink], ["rv2", "ACTIVE", "https://lab.example/r/rv2"]);
    const order = await prisma.clinicalOrder.findUniqueOrThrow({ where: { id: o.id } });
    assert.equal(order.status, "RESULTS_READY");
    const trend = await results.trend(tenantId, patientId, "loinc:2345-7");
    assert.deepEqual(trend.series.flatMap((s) => s.points.map((x) => x.valueNum)), [95], "only the corrected value is used");
    assert.equal(await pushes(), before + 1, "the ordering clinician is told about the correction once, not again by the v2 release");
    const push = await prisma.mobilePush.findFirstOrThrow({ where: { tenantId, templateId: "LAB_REPORT_CORRECTED" } });
    assert.equal(push.userId, docId);
    const a = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "LAB_REPORT_CORRECTED", resourceId: o.id } });
    assert.equal((a.metadata as Record<string, unknown>).encounterId, order.encounterId);
    assert.deepEqual(await corrected(o.labRef, "rv2", 2), { applied: false, duplicate: true, type: "LabReportCorrected" });
    assert.equal(await pushes(), before + 1, "a duplicate notifies nobody");
    // late structured values for the superseded version are ignored
    await prisma.labInboundEvent.deleteMany({ where: { tenantId, eventKey: "structured:rv1:1" } });
    assert.equal((await structured(o.labRef, "rv1", 1, 777)).applied, false);
    assert.equal(await prisma.labResultValue.count({ where: { tenantId, valueNum: 777 } }), 0);
  });

  it("the correction arrives before its release: v2 is held active without a link, then the release fills the link; v1 superseded once", async () => {
    const o = await newOrder();
    await released(o.labRef, "rv1b", 1);
    await corrected(o.labRef, "rv2b", 2);
    let [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.status, v2!.status, v2!.secureLink], ["SUPERSEDED", "ACTIVE", null]);
    await released(o.labRef, "rv2b", 2);
    [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.status, v2!.status, v2!.secureLink], ["SUPERSEDED", "ACTIVE", "https://lab.example/r/rv2b"]);
  });

  it("release of v2 before its LabReportCorrected (or without it, while the relay is not live) supersedes v1 and tells the clinician once", async () => {
    const o = await newOrder();
    await released(o.labRef, "rv1e", 1);
    const before = await pushes();
    await released(o.labRef, "rv2e", 2);
    const [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.status, v1!.supersededByVersion, v2!.status], ["SUPERSEDED", 2, "ACTIVE"]);
    assert.equal(await pushes(), before + 1);
    await corrected(o.labRef, "rv2e", 2);
    assert.equal(await pushes(), before + 1, "the later LabReportCorrected does not notify again");
  });

  it("a late original (v1 delivered after the correction) is stored superseded and nobody is told the result is ready", async () => {
    const o = await newOrder();
    await corrected(o.labRef, "rv2c", 2);
    await released(o.labRef, "rv2c", 2);
    const ready = await prisma.mobilePush.count({ where: { tenantId, templateId: "LAB_RESULT_READY" } });
    assert.equal((await released(o.labRef, "rv1c", 1)).applied, false);
    const [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.reportId, v1!.status, v2!.status], ["rv1c", "SUPERSEDED", "ACTIVE"]);
    assert.equal(await prisma.mobilePush.count({ where: { tenantId, templateId: "LAB_RESULT_READY" } }), ready);
  });

  it("revoking the correction leaves the original superseded (never resurrected) and the order no longer results-ready", async () => {
    const o = await newOrder();
    await released(o.labRef, "rv1d", 1);
    await corrected(o.labRef, "rv2d", 2);
    await released(o.labRef, "rv2d", 2);
    await results.handleInbound({ type: "LabReportRevoked", data: { reportId: "rv2d", orderId: o.labRef, labId: "lab_01", patientRef: patientId, reportVersion: 2, reasonCode: "CLERICAL_ERROR", revokedAt: "2027-02-12T09:00:00.000Z" } });
    const [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.status, v2!.status], ["SUPERSEDED", "WITHDRAWN"]);
    assert.equal((await prisma.clinicalOrder.findUniqueOrThrow({ where: { id: o.id } })).status, "IN_PROGRESS");
    // a correction for a version that was already revoked changes nothing
    await prisma.labInboundEvent.deleteMany({ where: { tenantId, eventKey: "corrected:rv2d:2" } });
    assert.equal((await corrected(o.labRef, "rv2d", 2)).applied, false);
  });

  it("Kiorex relay shape: events carry labOrderId = the Clinic's own order id; release, correction and revocation are placed even when no status event taught the Clinic the lab's order id", async () => {
    const k = ++n;
    const o = await orders.createDraft(tenantId, doc, { clinicId, patientId, tests: [{ nameEn: `Glucose relay ${k}` }] } as never);
    await orders.issue(tenantId, doc, o.id);
    const labRef = `lab_ord_relay_${stamp}_${k}`; // never announced to the Clinic by a status event
    const relay = (type: string, data: Record<string, unknown>) => results.handleInbound({ type, eventId: `kx-${type}-${k}-${String(data.reportId ?? "")}`, data: { ...data, orderId: labRef, labOrderId: o.id, clinicId } });
    assert.equal((await relay("LabResultReleased", { reportId: "rlv1", labId: "lab_01", reportVersion: 1, signedAt: "2027-02-10T12:00:00.000Z", secureLink: "https://lab.example/r/rlv1" })).applied, true);
    assert.equal((await relay("LabReportCorrected", { reportId: "rlv2", reportVersion: 2 })).applied, true);
    assert.equal((await relay("LabReportCorrected", { reportId: "rlv2", reportVersion: 2 })).duplicate, true, "exactly once");
    assert.equal((await relay("LabReportRevoked", { reportId: "rlv2", labId: "lab_01", reportVersion: 2, reasonCode: "CLERICAL_ERROR", revokedAt: "2027-02-12T09:00:00.000Z" })).applied, true);
    const [v1, v2] = await imports(o.id);
    assert.deepEqual([v1!.status, v2!.status], ["SUPERSEDED", "WITHDRAWN"]);
    // a labOrderId that names another clinic's order never resolves (tenant-scoped)
    await assert.rejects(() => results.handleInbound({ type: "LabReportCorrected", data: { reportId: "rlv3", orderId: labRef, labOrderId: o.id, clinicId: "another-clinic", reportVersion: 3 } }), NotFoundException);
  });

  it("refuses version < 2, an unknown order and another clinic (tenant-scoped through the order)", async () => {
    const o = await newOrder();
    await assert.rejects(() => corrected(o.labRef, "rvx", 1), BadRequestException);
    await assert.rejects(() => corrected("lab_ord_nobody", "rvy", 2), NotFoundException);
    await assert.rejects(() => corrected(o.labRef, "rvz", 2, { clinicId: "another-clinic" }), NotFoundException);
    assert.equal((await imports(o.id)).length, 0);
  });
});
