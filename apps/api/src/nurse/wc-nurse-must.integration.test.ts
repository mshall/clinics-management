/**
 * Wave 2 world-class Nurse MUST rows (contracts 1.56.0), real Postgres and real services:
 *  N01 assessments (scores, triggered tasks into the next visit checklist, critical prompt blocks signing until escalated, licence gate, AssessmentScored event
 *      without answers or scores, offline replay), N02 wound care (measurements, area, healing trend, photos outside the database, tissue and stage rules),
 *  N05 incident register (two-person review, actions must be done before closing, parallel review starts once), N06 amendments (original kept, versions under
 *      parallel amendments, corrected critical vital re-flagged, only the author or a manager).
 *  A general clinic gets 403 for every one of them and its data is untouched.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PlanKey, UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, seedVisit, type World } from "../home-visits/hv-test-kit";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { LocalUploadBlobStorage } from "../storage/local-upload-blob.storage";
import { AssessmentsService } from "./assessments.service";
import { IncidentsService } from "./incidents.service";
import { VisitRecordAmendmentsService } from "./visit-record-amendments.service";
import { VisitRecordService } from "./visit-record.service";
import { WoundsService } from "./wounds.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const uploadRoot = mkdtempSync(join(tmpdir(), "wc-nurse-"));
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};
// smallest valid JPEG header bytes + padding (type is sniffed from the bytes)
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(400, 1), Buffer.from([0xff, 0xd9])]);

describe("wave 2 Nurse MUST rows: N01 assessments, N02 wound care, N05 incidents, N06 amendments", () => {
  let w: World;
  let g: World; // general clinic
  let svc: { incidents: IncidentsService; amend: VisitRecordAmendmentsService; assess: AssessmentsService; wounds: WoundsService; records: VisitRecordService };
  let gsvc: typeof svc;
  let reporter: JwtUser;
  let manager2: JwtUser;
  const tenants: string[] = [];

  const services = async () => {
    const kit = await buildKit(prisma);
    const audit = new AuditService(p);
    const encounters = { finalize: async (_t: string, _v: unknown, id: string) => prisma.encounter.update({ where: { id }, data: { status: "FINALIZED", finalizedAt: new Date(), signedAt: new Date() } }) };
    return {
      incidents: new IncidentsService(p, audit),
      amend: new VisitRecordAmendmentsService(p, audit),
      assess: new AssessmentsService(p, audit, new OutboxEventService(p), kit.flags),
      wounds: new WoundsService(p, audit, new LocalUploadBlobStorage(uploadRoot), kit.flags),
      records: new VisitRecordService(p, encounters as never, audit),
    };
  };

  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}wn`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    g = await buildWorld(prisma, `${suffix}wg`, { plan: PlanKey.ENTERPRISE }); // a general clinic on the plan that INCLUDES pack_physio
    tenants.push(w.tenantId, g.tenantId);
    svc = await services();
    gsvc = await services();
    reporter = w.clinician.jwt;
    const m2 = await prisma.user.create({ data: { tenantId: w.tenantId, email: `mgr2.${suffix}@example.com`, passwordHash: "x", displayName: "Manager Two", role: UserRole.BRANCH_MANAGER } });
    manager2 = { userId: m2.id, tenantId: w.tenantId, email: m2.email, role: UserRole.BRANCH_MANAGER, additionalRoles: [], isTenantOwner: false } as JwtUser;
  });
  after(async () => {
    for (const t of tenants) await cleanup(prisma, t);
    await prisma.clinicalInstrumentLicence.deleteMany({ where: { evidenceRef: { startsWith: `test-${suffix}` } } });
    rmSync(uploadRoot, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it("a general clinic (even on Enterprise) gets 403 for every Nurse row and nothing is written", async () => {
    const gt = g.tenantId;
    const before = await prisma.clinicalIncident.count({ where: { tenantId: gt } });
    assert.equal(await code(gsvc.incidents.report(gt, g.admin.jwt, { category: "FALL", harm: "MINOR", occurredAt: new Date().toISOString(), summary: "Patient slipped in the bathroom" })), "NURSE_EDITION_REQUIRED");
    assert.equal(await code(gsvc.incidents.list(gt, {})), "NURSE_EDITION_REQUIRED");
    assert.equal(await code(gsvc.amend.history(gt, "x")), "NURSE_EDITION_REQUIRED");
    assert.equal(await code(gsvc.assess.catalogue(gt)), "FEATURE_DISABLED");
    assert.equal(await code(gsvc.assess.record(gt, g.clinician.jwt, { patientId: g.patient.id, instrument: "NRS_PAIN", answers: { pain: 3 } })), "FEATURE_DISABLED");
    assert.equal(await code(gsvc.wounds.create(gt, g.clinician.jwt, { patientId: g.patient.id, site: "heel", kind: "OTHER" })), "FEATURE_DISABLED");
    assert.equal(await prisma.clinicalIncident.count({ where: { tenantId: gt } }), before);
    assert.equal(await prisma.nursingAssessment.count({ where: { tenantId: gt } }), 0);
    assert.equal(await prisma.wound.count({ where: { tenantId: gt } }), 0);
  });

  it("N01: a high Norton score adds repositioning to the plan once; tasks pre-fill the next visit checklist; AssessmentScored carries no answers or score", async () => {
    const a = await svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, instrument: "NORTON", answers: { physical: "2", mental: "3", activity: "1", mobility: "2", continence: "3" }, clientRef: `n01-${suffix}` });
    assert.equal(a.score, 11);
    assert.equal(a.band, "HIGH");
    assert.equal(a.critical, false);
    const replay = await svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, instrument: "NORTON", answers: { physical: "2", mental: "3", activity: "1", mobility: "2", continence: "3" }, clientRef: `n01-${suffix}` });
    assert.equal(replay.id, a.id);
    assert.equal(replay.replayed, true);
    await svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, instrument: "NORTON", answers: { physical: "1", mental: "3", activity: "1", mobility: "2", continence: "3" } });
    const tasks = await svc.assess.tasks(w.tenantId, w.patient.id);
    assert.deepEqual(tasks.items.map((t) => t.code).sort(), ["PRESSURE_SURFACE", "REPOSITION_2H", "SKIN_CHECK"], "one open task per code, no duplicates");
    const ev = await prisma.outboxEvent.findFirstOrThrow({ where: { tenantId: w.tenantId, type: "AssessmentScored", aggregateId: a.id } });
    const payload = JSON.stringify(ev.payload);
    assert.match(payload, /"instrumentRef":"NORTON"/);
    assert.doesNotMatch(payload, /"score"|answers|physical|"band"|Test|Patient/, "no score, answers or names in the event");
    const { appt } = await seedVisit(prisma, w, { start: new Date(Date.now() + 7200_000) });
    const rec = await svc.records.getOrCreate(w.tenantId, reporter, appt.id);
    assert.ok((rec.checklist as { task: string }[]).some((c) => c.task.startsWith("Reposition the patient")), "repositioning is on the next visit's checklist");
    await svc.assess.closeTask(w.tenantId, reporter, tasks.items[0]!.id, "DONE");
    assert.equal(await code(svc.assess.closeTask(w.tenantId, reporter, tasks.items[0]!.id, "DONE")), "TASK_NOT_OPEN");
  });

  it("N01: a critical GCS blocks signing until the escalation is logged (never flagged); licence-gated scales refused until a human records the clearance", async () => {
    const { appt } = await seedVisit(prisma, w, { start: new Date(Date.now() + 10_800_000) });
    await svc.records.getOrCreate(w.tenantId, reporter, appt.id);
    await svc.records.update(w.tenantId, reporter, appt.id, { assessment: "Drowsy, responds to pain" });
    const crit = await svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, appointmentId: appt.id, instrument: "GCS", answers: { eye: "2", verbal: "2", motor: "4" } });
    assert.equal(crit.critical, true);
    assert.equal(await code(svc.records.sign(w.tenantId, reporter, appt.id)), "CRITICAL_ASSESSMENT_NOT_ESCALATED");
    await svc.assess.escalate(w.tenantId, reporter, crit.id, { action: "CALLED_123", note: "ambulance called" });
    assert.equal((await svc.records.sign(w.tenantId, reporter, appt.id)).status, "SIGNED");
    assert.equal(await code(svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, appointmentId: appt.id, instrument: "NRS_PAIN", answers: { pain: 2 } })), "VISIT_RECORD_LOCKED");
    assert.equal(await code(svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, instrument: "MORSE_FALL", answers: { history: "yes", secondary: "no", aid: "none", iv: "no", gait: "normal", mental: "oriented" } })), "INSTRUMENT_LICENCE_PENDING");
    assert.equal(await code(svc.assess.record(w.tenantId, reporter, { patientId: w.patient.id, instrument: "NRS_PAIN", answers: { pain: 12 } })), "INVALID_ANSWER");
    assert.equal(await code(svc.assess.record(w.tenantId, w.admin.jwt, { patientId: w.patient.id, instrument: "PSFS", answers: { activities: [{ name: "stairs", rating: 3 }] } })), "UNKNOWN_INSTRUMENT");
    const cat = await svc.assess.catalogue(w.tenantId);
    assert.equal(cat.items.find((i) => i.code === "MORSE_FALL")!.usable, false);
    assert.equal(cat.items.find((i) => i.code === "NORTON")!.usable, true);
  });

  it("N02: wound measurements give area and a healing trend; photos are stored outside the database by sniffed type; invalid inputs refused", async () => {
    const wd = await svc.wounds.create(w.tenantId, reporter, { patientId: w.patient.id, site: "right heel", kind: "DIABETIC_FOOT" });
    assert.equal(await code(svc.wounds.create(w.tenantId, reporter, { patientId: w.patient.id, site: "sacrum", kind: "PRESSURE_INJURY" })), 400);
    const m1 = await svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: 40, widthMm: 30, depthMm: 5, exudate: "MODERATE", tissue: { granulation: 60, slough: 40 } });
    assert.equal(m1.measurements[0]!.areaMm2, 942);
    await prisma.woundMeasurement.update({ where: { id: m1.measurementId }, data: { measuredAt: new Date(Date.now() - 14 * 86_400_000) } });
    const m2 = await svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: 30, widthMm: 20, exudate: "LOW", clientRef: `w-${suffix}` });
    assert.equal(m2.trend!.direction, "SMALLER");
    assert.equal(m2.trend!.changePct, -50); // 942 -> 471 mm2
    assert.equal((await svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: 30, widthMm: 20, exudate: "LOW", clientRef: `w-${suffix}` })).replayed, true);
    assert.equal(await code(svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: 10, widthMm: 10, exudate: "LOW", tissue: { granulation: 50 } })), 400);
    assert.equal(await code(svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: -1, widthMm: 10, exudate: "LOW" })), 400);
    const ph = await svc.wounds.addPhoto(w.tenantId, reporter, wd.id, m2.measurementId, { buffer: JPEG, size: JPEG.length });
    assert.equal(ph.photo.contentType, "image/jpeg");
    assert.ok(ph.photo.key.startsWith(`${w.tenantId}/`), "key is organisation-scoped, no patient data");
    assert.doesNotMatch(ph.photo.key, new RegExp(w.patient.id));
    assert.equal(await code(svc.wounds.addPhoto(w.tenantId, reporter, wd.id, m2.measurementId, { buffer: Buffer.from("<html>not an image</html>") })), "UNSUPPORTED_FILE_TYPE");
    const got = await svc.wounds.photo(w.tenantId, wd.id, ph.photo.key);
    const chunks: Buffer[] = [];
    for await (const c of got.stream) chunks.push(c as Buffer);
    assert.deepEqual(Buffer.concat(chunks), JPEG);
    assert.equal(await code(svc.wounds.photo(w.tenantId, wd.id, `${g.tenantId}/CLINICAL_PHOTO/2026/12/x`)), 404);
    await svc.wounds.close(w.tenantId, reporter, wd.id, "HEALED");
    assert.equal(await code(svc.wounds.measure(w.tenantId, reporter, wd.id, { lengthMm: 1, widthMm: 1, exudate: "NONE" })), "WOUND_NOT_OPEN");
  });

  it("N05: report, two-person review, actions before closing; parallel review starts once; field replays are idempotent", async () => {
    const inc = await svc.incidents.report(w.tenantId, reporter, { category: "FALL", harm: "MINOR", occurredAt: new Date(Date.now() - 3600_000).toISOString(), summary: "Patient fell while walking to the bathroom", patientId: w.patient.id, immediateAction: "Checked for injury, informed family", clientRef: `inc-${suffix}` });
    assert.equal(inc.status, "OPEN");
    assert.equal((await svc.incidents.report(w.tenantId, reporter, { category: "FALL", harm: "MINOR", occurredAt: new Date().toISOString(), summary: "Patient fell while walking to the bathroom", clientRef: `inc-${suffix}` })).id, inc.id);
    assert.equal(await code(svc.incidents.report(w.tenantId, reporter, { category: "FALL", harm: "MINOR", occurredAt: new Date(Date.now() + 86_400_000).toISOString(), summary: "Future incident is refused" })), 400);
    assert.equal(await code(svc.incidents.startReview(w.tenantId, reporter, inc.id)), "MANAGER_REQUIRED");
    const results = await Promise.all([svc.incidents.startReview(w.tenantId, w.admin.jwt, inc.id), svc.incidents.startReview(w.tenantId, manager2, inc.id)].map(code));
    assert.deepEqual(results.sort(), ["INCIDENT_NOT_OPEN", "OK"], "exactly one reviewer wins");
    const row = await prisma.clinicalIncident.findUniqueOrThrow({ where: { id: inc.id } });
    const reviewer = row.reviewedById === w.admin.row.id ? w.admin.jwt : manager2;
    const other = reviewer === manager2 ? w.admin.jwt : manager2;
    assert.equal(await code(svc.incidents.updateReview(w.tenantId, other, inc.id, { reviewNote: "x" })), "NOT_THE_REVIEWER");
    const r1 = await svc.incidents.updateReview(w.tenantId, reviewer, inc.id, { reviewNote: "Wet floor, no rail", addActions: [{ text: "Install a bathroom rail" }, { text: "Brief the family" }] });
    assert.equal(await code(svc.incidents.close(w.tenantId, reviewer, inc.id)), "ACTIONS_OPEN");
    await svc.incidents.updateReview(w.tenantId, reviewer, inc.id, { doneActionIds: r1.actions.map((a) => a.id) });
    const closed = await svc.incidents.close(w.tenantId, reviewer, inc.id);
    assert.equal(closed.status, "CLOSED");
    // a self-report by a manager cannot be reviewed by the same manager
    const own = await svc.incidents.report(w.tenantId, w.admin.jwt, { category: "NEAR_MISS", harm: "NONE", occurredAt: new Date().toISOString(), summary: "Wrong dose drawn up, caught before giving" });
    assert.equal(await code(svc.incidents.startReview(w.tenantId, w.admin.jwt, own.id)), "TWO_PERSON_RULE");
    const audits = await prisma.auditLog.findMany({ where: { tenantId: w.tenantId, resourceId: inc.id }, select: { action: true, metadata: true } });
    assert.ok(audits.some((a) => a.action === "incident.closed"));
    assert.doesNotMatch(JSON.stringify(audits), /bathroom/, "free text never in audit metadata");
  });

  it("N06: amendments keep the original, number versions under parallel writes, re-flag a corrected critical vital, author or manager only", async () => {
    const { appt } = await seedVisit(prisma, w, { start: new Date(Date.now() + 14_400_000) });
    await svc.records.getOrCreate(w.tenantId, reporter, appt.id);
    await svc.records.update(w.tenantId, reporter, appt.id, { assessment: "Stable", evaluation: "Good" });
    const v = await svc.records.recordVitals(w.tenantId, reporter, w.patient.id, appt.id, { systolic: 130, diastolic: 80, pulse: 70 });
    assert.equal(await code(svc.amend.amend(w.tenantId, reporter, appt.id, { reason: "typo fix", changes: [{ field: "assessment", after: "Stable, alert" }] })), "VISIT_RECORD_NOT_SIGNED");
    await svc.records.sign(w.tenantId, reporter, appt.id);
    assert.equal(await code(svc.amend.amend(w.tenantId, reporter, appt.id, { reason: "x", changes: [{ field: "assessment", after: "A" }] })), "AMENDMENT_REASON_REQUIRED");
    assert.equal(await code(svc.amend.amend(w.tenantId, w.other.jwt, appt.id, { reason: "not mine", changes: [{ field: "assessment", after: "A" }] })), "NOT_THE_AUTHOR");
    const par = await Promise.all([
      svc.amend.amend(w.tenantId, reporter, appt.id, { reason: "Corrected assessment wording", changes: [{ field: "assessment", after: "Stable, alert and oriented" }] }),
      svc.amend.amend(w.tenantId, w.admin.jwt, appt.id, { reason: "Corrected evaluation by manager", changes: [{ field: "evaluation", after: "Improving" }] }),
    ]);
    assert.deepEqual(par.map((x) => x.version).sort(), [1, 2]);
    const crit = await svc.amend.amend(w.tenantId, reporter, appt.id, { reason: "Systolic was misread: 210 not 130", vitals: [{ vitalsId: v.id, field: "systolic", after: 210 }] });
    assert.equal(crit.version, 3);
    assert.equal(crit.escalationRequired, true);
    const h = await svc.amend.history(w.tenantId, appt.id);
    assert.equal(h.original.fields.assessment, "Stable");
    assert.equal(h.current.fields.assessment, "Stable, alert and oriented");
    assert.equal(h.current.fields.evaluation, "Improving");
    assert.equal((h.original.vitals as Record<string, { systolic: number }>)[v.id]!.systolic, 130);
    assert.equal((h.current.vitals as Record<string, { systolic: number }>)[v.id]!.systolic, 210);
    assert.equal(h.amendments.length, 3);
    const signed = await prisma.visitRecord.findUniqueOrThrow({ where: { appointmentId: appt.id } });
    assert.equal(signed.assessment, "Stable", "the signed row itself never changes");
    assert.equal(await code(svc.amend.amend(w.tenantId, reporter, appt.id, { reason: "no change at all", changes: [{ field: "evaluation", after: "Improving" }] })), 400);
  });
});
