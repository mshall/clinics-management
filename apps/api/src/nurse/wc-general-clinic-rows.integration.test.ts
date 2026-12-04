/**
 * FC-WC (founder, 4 Dec 2026, contracts 1.62.0/1.63.0): the shared rows opened to general clinics, on the Nurse/Physio service widened by product CLINIC.
 *  S08: answers come only from the shared Kiorex survey page (signed link for a finished visit; the signed route records one answer per visit, replays the
 *       same responseId, refuses another with 409 ALREADY_ANSWERED, also in parallel); a low score opens a complaint; managers see the quality dashboard.
 *       Staff-recorded feedback stays Nurse/Physio.
 *  S12: credential expiry alerts for managers. S19: data requests (identity before release, one extension).
 *  Flags OFF give FEATURE_DISABLED; instalments and follow-ups stay Nurse/Physio only; existing Clinic data is untouched.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { verifySurveyToken } from "@kiorex/contracts";
import { AppointmentStatus, PlanKey } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, seedVisit, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { WcSharedRowsService } from "./wc-shared-rows.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const SECRET = "test-only-kiorex-webhook-secret-0123456789";
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("general clinics: S08 quality from the Kiorex survey, S12 credential alerts, S19 data requests (FC-WC)", () => {
  let g: World, other: World;
  let svc: WcSharedRowsService, off: WcSharedRowsService;
  const prevSecret = process.env.KIOREX_OUTBOX_WEBHOOK_SECRET;
  const finished = async (w: World, hoursAgo = 2) => {
    const { appt } = await seedVisit(prisma, w, { start: new Date(Date.now() - hoursAgo * 3_600_000) });
    return prisma.appointment.update({ where: { id: appt.id }, data: { status: AppointmentStatus.COMPLETED } });
  };
  before(async () => {
    process.env.KIOREX_OUTBOX_WEBHOOK_SECRET = SECRET;
    await prisma.$connect();
    g = await buildWorld(prisma, `${suffix}gc`, { plan: PlanKey.ENTERPRISE });
    other = await buildWorld(prisma, `${suffix}go`, { plan: PlanKey.ENTERPRISE });
    svc = new WcSharedRowsService(p, new AuditService(p), (await buildKit(prisma)).flags);
    off = new WcSharedRowsService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ off: ["clinic.feedback", "clinic.credential_alerts", "clinic.data_requests"] }))).flags);
  });
  after(async () => {
    if (prevSecret === undefined) delete process.env.KIOREX_OUTBOX_WEBHOOK_SECRET;
    else process.env.KIOREX_OUTBOX_WEBHOOK_SECRET = prevSecret;
    for (const w of [g, other]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("flags OFF: every opened row answers FEATURE_DISABLED; instalments and follow-ups stay Nurse/Physio only; staff-recorded feedback stays Nurse/Physio", async () => {
    const t = g.tenantId;
    const r = await Promise.all([() => off.feedbackSummary(t), () => off.credentialAlerts(t, g.admin.jwt), () => off.dataRequests(t)].map((f) => code(f())));
    assert.deepEqual(r, Array(3).fill("FEATURE_DISABLED"));
    const appt = await finished(g);
    assert.deepEqual(
      await Promise.all([() => svc.instalmentsDue(t), () => svc.followupsDue(t), () => svc.feedbackSubmit(t, g.admin.jwt, appt.id, { nps: 9 })].map((f) => code(f()))),
      Array(3).fill("VERTICAL_SCOPE_REQUIRED"),
    );
  });

  it("S08: a signed survey link only for a finished visit of the organisation; the token verifies with the organisation's secret and carries no patient data", async () => {
    const upcoming = (await seedVisit(prisma, g, { start: new Date(Date.now() + 86_400_000) })).appt;
    assert.equal(await code(svc.surveyLink(g.tenantId, upcoming.id)), "VISIT_NOT_COMPLETED");
    assert.equal(await code(svc.surveyLink(other.tenantId, upcoming.id)), 404);
    const appt = await finished(g);
    const l = await svc.surveyLink(g.tenantId, appt.id, { locale: "ar" });
    const v = verifySurveyToken(l.token, [SECRET]);
    assert.ok(v.ok);
    if (v.ok) {
      assert.equal(v.claims.product, "CLINIC");
      assert.equal(v.claims.orgRef, g.tenantId);
      assert.equal(v.claims.surveyRef, appt.id);
    }
    assert.equal(verifySurveyToken(l.token, ["another-secret-0123456789abcdef"]).ok, false);
    assert.doesNotMatch(Buffer.from(l.token.slice(3), "base64url").toString("latin1"), /Test|Patient|MRN|\+20/);
  });

  it("S08: the Kiorex answer is recorded once; the same responseId replays; another is ALREADY_ANSWERED (also in parallel); a low score opens a complaint the manager resolves", async () => {
    const appt = await finished(g);
    const body = { responseId: `resp_${suffix}_a`, nps: 3, comment: "Waited an hour", answeredAt: new Date().toISOString() };
    const par = await Promise.all([svc.surveyResponseForOrg(g.tenantId, appt.id, body), svc.surveyResponseForOrg(g.tenantId, appt.id, body), svc.surveyResponseForOrg(g.tenantId, appt.id, { ...body, responseId: `resp_${suffix}_b`, nps: 10 })].map((x) => x.then((r) => (r.replayed ? "REPLAY" : "NEW"), (e) => code(Promise.reject(e)))));
    assert.equal(par.filter((x) => x === "NEW").length, 1, JSON.stringify(par));
    assert.equal(await prisma.visitFeedback.count({ where: { appointmentId: appt.id } }), 1);
    const row = await prisma.visitFeedback.findUniqueOrThrow({ where: { appointmentId: appt.id } });
    const winner = row.responseId === body.responseId ? body : { ...body, responseId: `resp_${suffix}_b`, nps: 10 };
    assert.equal((await svc.surveyResponseForOrg(g.tenantId, appt.id, winner)).replayed, true);
    assert.equal(await code(svc.surveyResponseForOrg(g.tenantId, appt.id, { ...body, responseId: `resp_${suffix}_c` })), "ALREADY_ANSWERED");
    assert.equal(row.source, "KIOREX_SURVEY");

    // a clean low score on a second visit: ticket with SLA dates, then the manager's moves
    const appt2 = await finished(g);
    const low = await svc.surveyResponseForOrg(g.tenantId, appt2.id, { responseId: `resp_${suffix}_d`, nps: 2, answeredAt: new Date().toISOString() });
    assert.equal(low.lowScore, true);
    const f = await prisma.visitFeedback.findUniqueOrThrow({ where: { appointmentId: appt2.id } });
    assert.equal(f.ticketState, "OPEN");
    assert.ok(f.ticketAckDue && f.ticketResolveDue);
    assert.equal(await code(svc.ticketMove(g.tenantId, g.clinician.jwt, f.id, "ACKNOWLEDGED")), "MANAGER_REQUIRED");
    await svc.ticketMove(g.tenantId, g.admin.jwt, f.id, "ACKNOWLEDGED");
    await svc.ticketMove(g.tenantId, g.admin.jwt, f.id, "RESOLVED", "Called the patient and apologised");
    const sum = await svc.feedbackSummary(g.tenantId);
    assert.ok(sum.responses.fromKiorexSurvey >= 2);
    assert.ok(sum.nps.n >= 2);
    assert.equal(sum.openTickets.some((x) => x.id === f.id), false);
  });

  it("S08: the signed route refuses an unknown organisation, another organisation's visit, an unfinished visit and a bad score", async () => {
    const appt = await finished(g);
    const ok = { responseId: `resp_${suffix}_e`, nps: 8, answeredAt: new Date().toISOString() };
    assert.equal(await code(svc.surveyResponseForOrg("no-such-org", appt.id, ok)), "ORG_NOT_FOUND");
    assert.equal(await code(svc.surveyResponseForOrg(undefined, appt.id, ok)), "ORG_REF_REQUIRED");
    assert.equal(await code(svc.surveyResponseForOrg(other.tenantId, appt.id, ok)), "SURVEY_NOT_FOUND");
    const upcoming = (await seedVisit(prisma, g, { start: new Date(Date.now() + 86_400_000) })).appt;
    assert.equal(await code(svc.surveyResponseForOrg(g.tenantId, upcoming.id, ok)), "SURVEY_NOT_FOUND");
    assert.equal(await code(svc.surveyResponseForOrg(g.tenantId, appt.id, { ...ok, nps: 11 })), "INVALID_RESPONSE");
    assert.equal(await code(off.surveyResponseForOrg(g.tenantId, appt.id, ok)), "FEATURE_DISABLED");
    assert.equal(await prisma.visitFeedback.count({ where: { appointmentId: appt.id } }), 0);
  });

  it("S12: managers of a general clinic see licence expiry alerts; clinicians do not", async () => {
    await prisma.clinicianVerification.updateMany({ where: { tenantId: g.tenantId, userId: g.clinician.row.id }, data: { nextReverifyAt: new Date(Date.now() + 6 * 86_400_000) } });
    assert.equal(await code(svc.credentialAlerts(g.tenantId, g.clinician.jwt)), "MANAGER_REQUIRED");
    const a = await svc.credentialAlerts(g.tenantId, g.admin.jwt);
    assert.equal(a.items.find((x) => x.staffRef === g.clinician.row.id)?.threshold, 7);
  });

  it("S19: a general clinic logs a data request; nothing is released before identity is verified; another organisation's patient is unknown", async () => {
    assert.equal(await code(svc.dataRequestReceive(g.tenantId, g.admin.jwt, { patientId: other.patient.id, kind: "ACCESS" })), 404);
    const r = await svc.dataRequestReceive(g.tenantId, g.admin.jwt, { patientId: g.patient.id, kind: "PORTABILITY" });
    assert.equal(await code(svc.dataRequestMove(g.tenantId, g.admin.jwt, r.requestId, { to: "FULFILLED", outcome: { fulfilled: ["VISIT_SUMMARY"], withheld: [] } })), "DATA_REQUEST_MOVE_REFUSED");
    await svc.dataRequestMove(g.tenantId, g.admin.jwt, r.requestId, { to: "IDENTITY_VERIFIED", identityMethod: "NATIONAL_ID_SEEN" });
    assert.equal((await svc.dataRequests(g.tenantId)).items[0]!.state, "IDENTITY_VERIFIED");
  });
});
