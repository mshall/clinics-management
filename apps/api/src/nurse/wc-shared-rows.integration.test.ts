/**
 * Nurse and Physio side of shared rows S05, S07, S08, S12, S19 (real Postgres, shared engines rules):
 *  S05 instalments split exactly, recorded payments never above an instalment (also in parallel), completed when all paid; S07 physiotherapy next-session due
 *  list; S08 feedback with one complaint ticket on a low score and the manager's ticket moves; S12 credential expiry alerts for managers; S19 data requests
 *  that release nothing before identity is verified, one extension, overdue flag. A general clinic gets 403 on S05 and S07 (S08, S12, S19 opened by FC-WC).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PlanKey } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, seedVisit, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { splitInstalments, WcSharedRowsService } from "./wc-shared-rows.service";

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

describe("shared rows, Nurse and Physio side: S05, S07, S08, S12, S19", () => {
  let nurse: World, physio: World, general: World;
  let svc: WcSharedRowsService;
  before(async () => {
    await prisma.$connect();
    nurse = await buildWorld(prisma, `${suffix}sn`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    physio = await buildWorld(prisma, `${suffix}sp`);
    general = await buildWorld(prisma, `${suffix}sg`, { plan: PlanKey.ENTERPRISE });
    await prisma.tenantEntitlementOverride.create({ data: { tenantId: physio.tenantId, key: "pack_physio", valueJson: true, reason: "test", createdBy: physio.admin.row.id } });
    const kit = await buildKit(prisma);
    svc = new WcSharedRowsService(p, new AuditService(p), kit.flags);
  });
  after(async () => {
    for (const w of [nurse, physio, general]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("a general clinic gets 403 on the Nurse/Physio-only rows (instalments, follow-ups); feedback, credential alerts and data requests are open to it since FC-WC (wc-general-clinic-rows test)", async () => {
    const g = general.tenantId;
    const r = await Promise.all([() => svc.instalmentsDue(g), () => svc.followupsDue(g), () => svc.feedbackSummary(g), () => svc.credentialAlerts(g, general.admin.jwt), () => svc.dataRequests(g)].map((f) => code(f())));
    assert.deepEqual(r, ["VERTICAL_SCOPE_REQUIRED", "VERTICAL_SCOPE_REQUIRED", "OK", "OK", "OK"]);
  });

  it("S05: an exact split; payments never above an instalment, even in parallel; completed when all are paid", async () => {
    assert.deepEqual(splitInstalments(10001, 3), [3333, 3333, 3335]);
    const clinic = await prisma.clinic.findUniqueOrThrow({ where: { id: nurse.clinicId } });
    const inv = await prisma.invoice.create({ data: { tenantId: nurse.tenantId, clinicId: nurse.clinicId, patientId: nurse.patient.id, invoiceNumber: `INV-${suffix}`, currency: "EGP", backgroundColor: "#fff", sectionsSnapshot: {}, patientName: "x", clinicNameEn: clinic.nameEn, clinicNameAr: clinic.nameAr, clinicAddressEn: "a", clinicAddressAr: "a", clinicPhone: "1", clinicEmail: "e@x.test", clinicLicenseNumber: "L", lines: { create: [{ purpose: "Home care", amountPaid: 1000 }] } } });
    assert.equal(await code(svc.instalmentsCreate(nurse.tenantId, nurse.clinician.jwt, { invoiceId: inv.id, count: 3, firstDueOn: "2026-12-10", intervalDays: 30 })), "MONEY_ROLE_REQUIRED");
    const plan = await svc.instalmentsCreate(nurse.tenantId, nurse.admin.jwt, { invoiceId: inv.id, count: 3, firstDueOn: "2026-12-10", intervalDays: 30 });
    assert.deepEqual(plan.schedule.map((x) => x.amountMinor), [33333, 33333, 33334]);
    assert.equal(await code(svc.instalmentsCreate(nurse.tenantId, nurse.admin.jwt, { invoiceId: inv.id, count: 2, firstDueOn: "2026-12-10", intervalDays: 30 })), "PLAN_EXISTS");
    const par = await Promise.all([svc.instalmentPay(nurse.tenantId, nurse.admin.jwt, plan.id, { index: 0, amountMinor: 20000, method: "CASH" }), svc.instalmentPay(nurse.tenantId, nurse.admin.jwt, plan.id, { index: 0, amountMinor: 20000, method: "CASH" })].map(code));
    assert.deepEqual(par.sort(), ["ABOVE_INSTALMENT", "OK"]);
    await svc.instalmentPay(nurse.tenantId, nurse.admin.jwt, plan.id, { index: 0, amountMinor: 13333, method: "CARD" });
    await svc.instalmentPay(nurse.tenantId, nurse.admin.jwt, plan.id, { index: 1, amountMinor: 33333, method: "TRANSFER" });
    const due = await svc.instalmentsDue(nurse.tenantId, new Date("2027-02-20T00:00:00Z"));
    assert.deepEqual(due.items.map((x) => [x.index, x.overdue]), [[2, true]]);
    const done = await svc.instalmentPay(nurse.tenantId, nurse.admin.jwt, plan.id, { index: 2, amountMinor: 33334, method: "WALLET" });
    assert.equal(done.status, "COMPLETED");
    assert.equal(done.paidMinor, 100000);
  });

  it("S07: a physiotherapy plan with sessions left and nothing booked is due a week after the last session", async () => {
    const plan = await prisma.physioTreatmentPlan.create({ data: { tenantId: physio.tenantId, patientId: physio.patient.id, clinicianId: physio.clinician.row.id, sessionCount: 6, sessionsCompleted: 2, frequencyPerWeek: 2 } });
    await prisma.physioProgressNote.create({ data: { tenantId: physio.tenantId, planId: plan.id, patientId: physio.patient.id, clinicianId: physio.clinician.row.id, sessionNo: 2, createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const due = await svc.followupsDue(physio.tenantId);
    assert.ok(due.items.some((x) => x.planId === plan.id && ["DUE", "OVERDUE"].includes(x.status)));
    assert.equal(await code(svc.followupsDue(nurse.tenantId)), "VERTICAL_SCOPE_REQUIRED", "the follow-up row is physiotherapy only");
  });

  it("S08: a low score opens one complaint ticket with SLA dates; the manager acknowledges and resolves it with a note", async () => {
    const { appt } = await seedVisit(prisma, nurse, { start: new Date(Date.now() - 3_600_000) });
    assert.equal(await code(svc.feedbackSubmit(nurse.tenantId, nurse.admin.jwt, appt.id, { nps: 11 })), "INVALID_FEEDBACK");
    const f = await svc.feedbackSubmit(nurse.tenantId, nurse.admin.jwt, appt.id, { nps: 3, rating: 2, comment: "Nurse was late" });
    assert.equal(f.lowScore, true);
    assert.equal(f.ticketState, "OPEN");
    assert.equal(await code(svc.feedbackSubmit(nurse.tenantId, nurse.admin.jwt, appt.id, { nps: 9 })), "FEEDBACK_EXISTS");
    assert.equal(await code(svc.ticketMove(nurse.tenantId, nurse.clinician.jwt, f.id, "ACKNOWLEDGED")), "MANAGER_REQUIRED");
    await svc.ticketMove(nurse.tenantId, nurse.admin.jwt, f.id, "ACKNOWLEDGED");
    assert.equal(await code(svc.ticketMove(nurse.tenantId, nurse.admin.jwt, f.id, "RESOLVED")), "RESOLUTION_NOTE_REQUIRED");
    await svc.ticketMove(nurse.tenantId, nurse.admin.jwt, f.id, "RESOLVED", "Rescheduled with an earlier slot and apologised");
    const sum = await svc.feedbackSummary(nurse.tenantId);
    assert.equal(sum.nps.n, 1);
    assert.equal(sum.openTickets.length, 0);
  });

  it("S12: managers see licence expiry alerts at 90/60/30/7 days and once expired", async () => {
    await prisma.clinicianVerification.updateMany({ where: { tenantId: nurse.tenantId, userId: nurse.clinician.row.id }, data: { nextReverifyAt: new Date(Date.now() + 20 * 86_400_000) } });
    assert.equal(await code(svc.credentialAlerts(nurse.tenantId, nurse.clinician.jwt)), "MANAGER_REQUIRED");
    const a = await svc.credentialAlerts(nurse.tenantId, nurse.admin.jwt);
    const mine = a.items.find((x) => x.staffRef === nurse.clinician.row.id)!;
    assert.equal(mine.threshold, 30);
    assert.ok(mine.staffName);
  });

  it("S19: nothing is released before identity is verified; one extension with a reason; overdue is flagged", async () => {
    const d = await svc.dataRequestReceive(nurse.tenantId, nurse.admin.jwt, { patientId: physio.patient.id, kind: "ACCESS" }).catch((e) => e);
    assert.equal((d as { status?: number }).status, 404, "another organisation's patient is unknown");
    const r = await svc.dataRequestReceive(nurse.tenantId, nurse.admin.jwt, { patientId: nurse.patient.id, kind: "ACCESS" });
    assert.equal(r.state, "RECEIVED");
    assert.equal(r.policySource, "DEFAULT_PENDING_COUNSEL");
    assert.equal(await code(svc.dataRequestMove(nurse.tenantId, nurse.admin.jwt, r.requestId, { to: "FULFILLED", outcome: { fulfilled: ["VISIT_RECORDS"], withheld: [] } })), "DATA_REQUEST_MOVE_REFUSED");
    await svc.dataRequestMove(nurse.tenantId, nurse.admin.jwt, r.requestId, { to: "IDENTITY_VERIFIED", identityMethod: "NATIONAL_ID_SEEN" });
    const ext = await svc.dataRequestMove(nurse.tenantId, nurse.admin.jwt, r.requestId, { extendReason: "Large archive to collect" });
    assert.equal(ext.extended, true);
    assert.equal(await code(svc.dataRequestMove(nurse.tenantId, nurse.admin.jwt, r.requestId, { extendReason: "again" })), "DATA_REQUEST_MOVE_REFUSED");
    const list = await svc.dataRequests(nurse.tenantId, new Date(Date.now() + 200 * 86_400_000));
    assert.equal(list.items[0]!.overdue, true);
  });
});
