/**
 * Nurse and Physio side of shared rows S02, S09, S10, S11, S15, S21, S23 (real Postgres):
 *  S02/S15 the vertical flag gates a physiotherapist's waitlist and telehealth (and a Nurse organisation's telehealth) while a general clinic and a
 *  physio-pack clinic's doctors are unaffected; S09 dashboard without patient data; S10 inventory ledger (FEFO, expired lots never used, shortage refuses,
 *  idempotent, exact under parallel use); S11 equipment service and downtime; S21 referrer link (initials only, revocable); S23 self check-in by a signed
 *  QR on the day only.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { AppointmentStatus, PlanKey } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { PhysioWcService } from "../clinical/physio-wc.service";
import { assertVerticalFeature } from "../common/vertical-gates";
import { buildKit, buildWorld, cleanup, seedVisit, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { assertTelehealthBookable } from "../telehealth/telehealth-availability";
import { checkinToken, WcOpsRowsService } from "./wc-ops-rows.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("shared rows, Nurse and Physio side: S02, S09, S10, S11, S15, S21, S23", () => {
  let nurse: World, physio: World, general: World;
  let ops: WcOpsRowsService;
  let wc: PhysioWcService;
  let flagsOn: Awaited<ReturnType<typeof buildKit>>["flags"];
  let flagsOff: Awaited<ReturnType<typeof buildKit>>["flags"];
  const updated: string[] = [];
  before(async () => {
    process.env.JWT_SECRET ??= "ci-only-not-production-min-32-characters";
    await prisma.$connect();
    nurse = await buildWorld(prisma, `${suffix}on`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    physio = await buildWorld(prisma, `${suffix}op`);
    general = await buildWorld(prisma, `${suffix}og`, { plan: PlanKey.ENTERPRISE });
    await prisma.tenantEntitlementOverride.create({ data: { tenantId: physio.tenantId, key: "pack_physio", valueJson: true, reason: "test", createdBy: physio.admin.row.id } });
    await prisma.user.update({ where: { id: physio.clinician.row.id }, data: { profession: "PHYSIOTHERAPIST" } });
    flagsOn = (await buildKit(prisma)).flags;
    flagsOff = (await buildKit(prisma, snapshotFor({ off: ["clinic.physio_waitlist", "clinic.physio_telehealth", "nurse.telehealth"] }))).flags;
    const audit = new AuditService(p);
    ops = new WcOpsRowsService(p, audit, { updateStatus: async (_t: string, id: string, s: AppointmentStatus) => { updated.push(id); return prisma.appointment.update({ where: { id }, data: { status: s } }); } } as never, flagsOn);
    wc = new PhysioWcService(p, audit, new OutboxEventService(p), {} as never, flagsOn);
  });
  after(async () => {
    for (const w of [nurse, physio, general]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("S02 and S15: the vertical flag gates a physiotherapist's waitlist and telehealth and a Nurse organisation's telehealth; general clinics and doctors unaffected", async () => {
    assert.equal(await code(assertVerticalFeature(p, flagsOff, physio.tenantId, physio.clinician.row.id, { physio: "clinic.physio_waitlist" })), "FEATURE_DISABLED");
    assert.equal(await code(assertVerticalFeature(p, flagsOff, physio.tenantId, physio.other.row.id, { physio: "clinic.physio_waitlist" })), "OK", "the clinic's doctors keep their waitlist");
    assert.equal(await code(assertVerticalFeature(p, flagsOff, general.tenantId, general.clinician.row.id, { nurse: "nurse.telehealth", physio: "clinic.physio_telehealth" })), "OK", "general clinic unchanged");
    assert.equal(await code(assertVerticalFeature(p, flagsOn, physio.tenantId, physio.clinician.row.id, { physio: "clinic.physio_waitlist" })), "OK");
    for (const w of [physio, nurse]) await prisma.clinicianTelehealthSetting.create({ data: { tenantId: w.tenantId, clinicianId: w.clinician.row.id, offersTelehealth: true } });
    assert.equal(await code(assertTelehealthBookable({ prisma: prisma as never, flags: flagsOff }, physio.tenantId, physio.clinician.row.id)), "FEATURE_DISABLED");
    assert.equal(await code(assertTelehealthBookable({ prisma: prisma as never, flags: flagsOff }, nurse.tenantId, nurse.clinician.row.id)), "FEATURE_DISABLED");
    assert.equal(await code(assertTelehealthBookable({ prisma: prisma as never, flags: flagsOn }, nurse.tenantId, nurse.clinician.row.id)), "OK");
  });

  it("S09: the dashboard counts visits by outcome and per clinician, managers only, no patient data; a general clinic gets 403", async () => {
    const { appt } = await seedVisit(prisma, nurse, { start: new Date(Date.now() - 3_600_000) });
    await prisma.appointment.update({ where: { id: appt.id }, data: { status: AppointmentStatus.COMPLETED } });
    const from = new Date(Date.now() - 7 * 86_400_000).toISOString(), to = new Date(Date.now() + 86_400_000).toISOString();
    assert.equal(await code(ops.analytics(nurse.tenantId, nurse.clinician.jwt, { from, to })), "MANAGER_REQUIRED");
    const a = await ops.analytics(nurse.tenantId, nurse.admin.jwt, { from, to });
    assert.ok(a.visits.completed >= 1);
    assert.doesNotMatch(JSON.stringify(a), /Test|Patient|MRN|Example St/);
    assert.equal(await code(ops.analytics(general.tenantId, general.admin.jwt, { from, to })), "VERTICAL_SCOPE_REQUIRED");
    assert.equal(await code(ops.analytics(nurse.tenantId, nurse.admin.jwt, { from: "2026-01-01", to: "2026-12-31" })), 400);
  });

  it("S10: FEFO use, an expired lot is never used, a shortage refuses everything, replays are idempotent and parallel use never goes below zero", async () => {
    await ops.inventoryDefine(nurse.tenantId, nurse.admin.jwt, { sku: "GAUZE", name: "Gauze pack", unit: "pack", min: 5, max: 20 });
    await ops.inventoryReceive(nurse.tenantId, nurse.admin.jwt, { sku: "GAUZE", qty: 3, lotNo: "OLD", expiresOn: "2026-01-01", idempotencyKey: `rcv-old-${suffix}` });
    const soon = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10);
    const a = await ops.inventoryReceive(nurse.tenantId, nurse.admin.jwt, { sku: "GAUZE", qty: 4, lotNo: "A", expiresOn: soon, idempotencyKey: `rcv-a-${suffix}` });
    const b = await ops.inventoryReceive(nurse.tenantId, nurse.admin.jwt, { sku: "GAUZE", qty: 4, lotNo: "B", expiresOn: later, idempotencyKey: `rcv-b-${suffix}` });
    assert.equal((await ops.inventoryReceive(nurse.tenantId, nurse.admin.jwt, { sku: "GAUZE", qty: 4, lotNo: "B", expiresOn: later, idempotencyKey: `rcv-b-${suffix}` })).lotId, b.lotId);
    const used = await ops.inventoryConsume(nurse.tenantId, nurse.clinician.jwt, { sku: "GAUZE", qty: 5, idempotencyKey: `use-1-${suffix}` });
    assert.deepEqual(used.lots, [{ lotId: a.lotId, qty: 4 }, { lotId: b.lotId, qty: 1 }], "first expiry first; the expired lot is skipped");
    assert.equal((await ops.inventoryConsume(nurse.tenantId, nurse.clinician.jwt, { sku: "GAUZE", qty: 5, idempotencyKey: `use-1-${suffix}` })).replayed, true);
    assert.notEqual(await code(ops.inventoryConsume(nurse.tenantId, nurse.clinician.jwt, { sku: "GAUZE", qty: 10, idempotencyKey: `use-2-${suffix}` })), "OK", "shortage refused");
    const par = await Promise.all([1, 2, 3, 4].map((i) => code(ops.inventoryConsume(nurse.tenantId, nurse.clinician.jwt, { sku: "GAUZE", qty: 1, idempotencyKey: `use-p${i}-${suffix}` }))));
    assert.equal(par.filter((x) => x === "OK").length, 3, "only the 3 left are used");
    const st = await ops.inventoryStatus(nurse.tenantId);
    assert.equal(st.items.find((i) => i.sku === "GAUZE")!.onHand, 3, "only the 3 expired units remain (kept for disposal, never used)");
    assert.ok(st.reorder.some((r) => (r as { sku: string }).sku === "GAUZE"));
  });

  it("S11: service moves the next due date; down needs a reason; the due list flags overdue; physiotherapy only", async () => {
    const e = await ops.equipmentAdd(physio.tenantId, physio.admin.jwt, { name: "Ultrasound therapy unit", kind: "ULTRASOUND", serviceIntervalDays: 180, nextServiceOn: "2026-01-01" });
    assert.equal((await ops.equipmentList(physio.tenantId)).items[0]!.serviceOverdue, true);
    assert.equal(await code(ops.equipmentEvent(physio.tenantId, physio.clinician.jwt, e.id, { kind: "DOWN" })), "REASON_REQUIRED");
    await ops.equipmentEvent(physio.tenantId, physio.clinician.jwt, e.id, { kind: "DOWN", note: "Probe cracked" });
    assert.equal(await code(ops.equipmentEvent(physio.tenantId, physio.clinician.jwt, e.id, { kind: "DOWN", note: "again" })), "ALREADY_DOWN");
    await ops.equipmentEvent(physio.tenantId, physio.clinician.jwt, e.id, { kind: "UP" });
    await ops.equipmentEvent(physio.tenantId, physio.clinician.jwt, e.id, { kind: "SERVICE", note: "Annual service" });
    const it2 = (await ops.equipmentList(physio.tenantId)).items[0]!;
    assert.equal(it2.status, "IN_SERVICE");
    assert.equal(it2.serviceOverdue, false);
    assert.equal(await code(ops.equipmentList(nurse.tenantId)), "VERTICAL_SCOPE_REQUIRED");
  });

  it("S21: the referring doctor's link shows progress and, once discharged, the letter with initials only; revocable", async () => {
    const ref = await prisma.physioReferral.create({ data: { tenantId: physio.tenantId, patientId: physio.patient.id, source: "ATTACHED_DOCUMENT", referringDoctorName: "Dr Ortho" } });
    await prisma.physioTreatmentPlan.create({ data: { tenantId: physio.tenantId, patientId: physio.patient.id, clinicianId: physio.clinician.row.id, referralId: ref.id, sessionCount: 6, sessionsCompleted: 6, frequencyPerWeek: 2, status: "DISCHARGED", dischargedAt: new Date(), dischargeSummary: "Back to work" } });
    const link = await wc.referrerLinkCreate(physio.tenantId, physio.clinician.jwt, ref.id);
    const raw = link.path.split("/").pop()!;
    const v = await wc.referrerView(raw);
    assert.equal(v.patientInitials, "TP");
    assert.equal(v.plans[0]!.letter!.summary, "Back to work");
    assert.doesNotMatch(JSON.stringify(v), /"Test"|Test Patient|MRN|phone/);
    await wc.referrerLinkRevoke(physio.tenantId, physio.clinician.jwt, link.linkId);
    assert.equal(await code(wc.referrerView(raw)), 404);
    assert.ok((await prisma.referrerLink.findFirstOrThrow({ where: { id: link.linkId } })).tokenHash === createHash("sha256").update(raw, "utf8").digest("hex"));
  });

  it("S23: the signed QR checks the patient in once, only on the day and from 2 hours before to 30 minutes after; a forged code is refused", async () => {
    const start = new Date(Date.now() + 60 * 60_000);
    const appt = await prisma.appointment.create({ data: { tenantId: physio.tenantId, clinicId: physio.clinicId, patientId: physio.patient.id, clinicianId: physio.clinician.row.id, startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), status: AppointmentStatus.CONFIRMED, feeAmount: 300 } });
    const l = await ops.checkinLink(physio.tenantId, appt.id);
    const token = l.path.split("/").pop()!;
    assert.equal(await code(ops.selfCheckin(token.slice(0, -1) + (token.endsWith("x") ? "y" : "x"))), 404); // always a different last character (was flaky 1 in 64)
    assert.equal(await code(ops.selfCheckin(checkinToken(appt.id, "2020-01-01").replace(/\..*/, ".forged"))), 404);
    assert.equal(await code(ops.selfCheckin(token, new Date(start.getTime() - 3 * 3_600_000))), "OUTSIDE_CHECKIN_WINDOW");
    assert.equal((await ops.selfCheckin(token)).status, "CHECKED_IN");
    assert.equal((await ops.selfCheckin(token)).replayed, true);
    assert.deepEqual(updated, [appt.id], "checked in exactly once");
    assert.equal(await code(ops.checkinLink(nurse.tenantId, appt.id)), "VERTICAL_SCOPE_REQUIRED");
  });
});
