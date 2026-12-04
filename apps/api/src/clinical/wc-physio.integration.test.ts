/**
 * Wave 2 world-class Physiotherapy rows (contracts 1.56.0), real Postgres and real services:
 *  T01 workspace context and episodes, T02 outcome measures (licence gate, one-use self-completion link, exactly once under parallel submits, no patient data on
 *  the page, AssessmentScored without answers), T03 exercise library with media, programme from the library, patient ticks and adherence, T04 body chart,
 *  T05 group classes (capacity exact under parallel bookings, waitlist promotion), T06 discharge letter (structured and Arabic PDF), T07 authorised sessions.
 *  A general clinic on Enterprise (whose plan includes pack_physio but never enabled it) sees none of it.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PlanKey } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { LocalUploadBlobStorage } from "../storage/local-upload-blob.storage";
import { PhysioWcService } from "./physio-wc.service";
import { PhysioService } from "./physio.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const uploadRoot = mkdtempSync(join(tmpdir(), "wc-physio-"));
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(300, 2), Buffer.from([0xff, 0xd9])]);
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("wave 2 Physiotherapy rows T01-T07", () => {
  let w: World; // physio clinic (pack enabled)
  let g: World; // general clinic on Enterprise (plan includes the pack, never enabled)
  let wc: PhysioWcService;
  let physio: PhysioService;
  let planId: string;
  const tenants: string[] = [];

  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}tp`, { plan: PlanKey.PRO });
    g = await buildWorld(prisma, `${suffix}tg`, { plan: PlanKey.ENTERPRISE });
    tenants.push(w.tenantId, g.tenantId);
    await prisma.tenantEntitlementOverride.create({ data: { tenantId: w.tenantId, key: "pack_physio", valueJson: true, reason: "physiotherapy pack purchased (test)", createdBy: w.admin.row.id } });
    const kit = await buildKit(prisma);
    const audit = new AuditService(p);
    wc = new PhysioWcService(p, audit, new OutboxEventService(p), new LocalUploadBlobStorage(uploadRoot), kit.flags);
    physio = new PhysioService(p, audit, { queueMessage: async () => ({ id: "m1", status: "QUEUED" }) } as never, kit.flags, wc);
    const ref = await physio.createReferral(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, source: "ATTACHED_DOCUMENT", referringDoctorName: "Dr Ortho", diagnosis: "Low back pain" });
    const a = await physio.createAssessment(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, complaint: "Low back pain", painNrs: 7, functionalGoals: [{ text: "Sit for one hour" }] });
    const plan = await physio.createPlan(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, referralId: ref.id, assessmentId: a.id, sessionCount: 6, frequencyPerWeek: 2 });
    planId = plan.id as string;
  });
  after(async () => {
    for (const t of tenants) await cleanup(prisma, t);
    rmSync(uploadRoot, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it("a general clinic on Enterprise sees no physiotherapy workspace and every physiotherapy route is refused; group classes (T05) reach every clinic (FC-WC)", async () => {
    const ws = await wc.workspace(g.tenantId);
    assert.equal(ws.enabled, false);
    assert.deepEqual(ws.features, { outcomes: false, hepApp: false, groups: false, insurance: false });
    const refused = await Promise.all([() => wc.episodes(g.tenantId, g.patient.id), () => wc.instruments(g.tenantId), () => wc.library(g.tenantId, {})].map((f) => code(f())));
    assert.deepEqual(refused, Array(3).fill("PHYSIO_PACK_REQUIRED"));
    const grp = await wc.createGroup(g.tenantId, g.admin.jwt, { clinicId: g.clinicId, clinicianId: g.clinician.row.id, title: "Diabetes education", startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date(Date.now() + 90_000_000).toISOString(), capacity: 6 });
    assert.equal((await wc.book(g.tenantId, g.admin.jwt, grp.id, g.patient.id)).status, "BOOKED");
    assert.ok((await wc.listGroups(g.tenantId, {})).items.some((x) => x.id === grp.id));
    const physioWs = await wc.workspace(w.tenantId);
    assert.equal(physioWs.enabled, true);
    assert.deepEqual(physioWs.features, { outcomes: true, hepApp: true, groups: true, insurance: true });
  });

  it("T04 body chart and T01 episodes: the pain map is saved with the assessment and the episode shows sessions used and remaining", async () => {
    const a = await prisma.physioAssessment.findFirstOrThrow({ where: { tenantId: w.tenantId } });
    assert.equal(await code(wc.setBodyChart(w.tenantId, w.clinician.jwt, a.id, [{ region: "TAIL", side: "LEFT", view: "BACK", kind: "PAIN", intensity: 5 }])), 400);
    const r = await wc.setBodyChart(w.tenantId, w.clinician.jwt, a.id, [{ region: "LOWER_BACK", side: "CENTRE", view: "BACK", kind: "PAIN", intensity: 7 }, { region: "THIGH", side: "LEFT", view: "BACK", kind: "RADIATING", intensity: 4 }]);
    assert.equal((r.bodyChart as unknown[]).length, 2);
    const ep = await wc.episodes(w.tenantId, w.patient.id);
    assert.equal(ep.plans[0]!.sessionsRemaining, 6);
    assert.equal((ep.assessments[0]!.bodyChart as unknown[]).length, 2);
  });

  it("T02: clinician and patient-completed scores; the link shows no patient data and accepts exactly one submission; licence gate; no answers in the event", async () => {
    assert.equal(await code(wc.recordScore(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, instrument: "MORSE_FALL", answers: {} })), "INSTRUMENT_LICENCE_PENDING");
    await wc.recordScore(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, planId, instrument: "PSFS", answers: { activities: [{ name: "Sitting 1 hour", rating: 2 }, { name: "Lifting", rating: 3 }] } });
    const inv = await wc.createInvite(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, planId, instrument: "PSFS" });
    assert.equal(await code(wc.createInvite(w.tenantId, w.clinician.jwt, { patientId: w.patient.id, instrument: "GCS" })), "UNKNOWN_INSTRUMENT");
    const page = await wc.publicInvite(inv.token);
    assert.doesNotMatch(JSON.stringify(page), new RegExp(`"Test"|Test Patient|${w.patient.id}|MRN-`), "no patient data on the page");
    assert.equal(page.instrument.code, "PSFS");
    const answers = { activities: [{ name: "Sitting 1 hour", rating: 7 }, { name: "Lifting", rating: 6 }] };
    const results = await Promise.all([wc.publicSubmit(inv.token, answers), wc.publicSubmit(inv.token, answers), wc.publicSubmit(inv.token, answers)].map(code));
    assert.deepEqual(results.sort(), ["ALREADY_COMPLETED", "ALREADY_COMPLETED", "OK"]);
    assert.equal(await prisma.physioOutcomeScore.count({ where: { inviteId: inv.inviteId } }), 1);
    assert.equal(await code(wc.publicSubmit("not-a-token", answers)), 404);
    const sum = await wc.outcomes(w.tenantId, w.patient.id);
    const psfs = sum.items.find((x) => x.instrument === "PSFS")!;
    assert.equal(psfs.baseline, 2.5);
    assert.equal(psfs.latest, 6.5);
    assert.equal(psfs.improvement, 4);
    assert.deepEqual(psfs.points.map((x) => x.completedBy), ["CLINICIAN", "PATIENT"]);
    const evs = await prisma.outboxEvent.findMany({ where: { tenantId: w.tenantId, type: "AssessmentScored" } });
    assert.equal(evs.length, 2);
    assert.doesNotMatch(JSON.stringify(evs.map((e) => e.payload)), /Sitting|Lifting|"score"|rating/);
  });

  it("T03: library exercise with an image, programme from the library, patient ticks today (idempotent), adherence, media only from the programme", async () => {
    const ex = await wc.saveLibraryItem(w.tenantId, w.clinician.jwt, null, { nameEn: "Bridge", nameAr: "الجسر", instructionsEn: "Lift hips slowly", instructionsAr: "ارفع الحوض ببطء", bodyRegion: "LOWER_BACK", defaultSets: 3, defaultReps: 10 });
    const ex2 = await wc.saveLibraryItem(w.tenantId, w.clinician.jwt, null, { nameEn: "Cat-cow", nameAr: "القطة والبقرة", instructionsEn: "Arch and round the back", instructionsAr: "قوس الظهر ثم استدره", bodyRegion: "LOWER_BACK", defaultSets: 2, defaultReps: 8 });
    const withMedia = await wc.addLibraryMedia(w.tenantId, w.clinician.jwt, ex.id, "CLINICAL_PHOTO", { buffer: JPEG });
    assert.equal(withMedia.media.length, 1);
    const prog = await wc.programmeFromLibrary(w.tenantId, w.clinician.jwt, planId, [{ libraryItemId: ex.id, reps: 12 }, { libraryItemId: ex2.id }]);
    assert.equal(prog.programme[0]!.reps, 12);
    assert.equal(prog.programme[0]!.media!.length, 1);
    const prog2 = await wc.programmeFromLibrary(w.tenantId, w.clinician.jwt, planId, [{ libraryItemId: ex.id, reps: 15 }]);
    assert.equal(prog2.programme[0]!.ref, prog.programme[0]!.ref, "an exercise kept in the programme keeps its ref (adherence continues)");
    await wc.programmeFromLibrary(w.tenantId, w.clinician.jwt, planId, [{ libraryItemId: ex.id }, { libraryItemId: ex2.id }]);
    const raw = `tok-${suffix}`;
    await prisma.physioHepLink.create({ data: { tenantId: w.tenantId, planId, tokenHash: createHash("sha256").update(raw).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000) } });
    const today = await wc.publicToday(raw);
    assert.equal(today.exercises.length, 2);
    assert.doesNotMatch(JSON.stringify(today), new RegExp(`Test Patient|${w.patient.id}|MRN-|Low back pain`));
    const ref = today.exercises[0]!.ref;
    await Promise.all([wc.publicMarkDone(raw, { ref }), wc.publicMarkDone(raw, { ref, setsDone: 3 })]);
    await wc.publicMarkDone(raw, { ref, date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) });
    assert.equal(await code(wc.publicMarkDone(raw, { ref, date: "2020-01-01" })), 400);
    assert.equal(await code(wc.publicMarkDone(raw, { ref: "nope" })), 400);
    assert.equal(await prisma.hepAdherenceLog.count({ where: { planId } }), 2, "one row per exercise per day");
    const adh = await wc.adherence(w.tenantId, planId);
    assert.equal(adh.exercises.find((x) => x.ref === ref)!.daysDone, 2);
    assert.equal(adh.exercises.find((x) => x.ref !== ref)!.daysDone, 0);
    const m = await wc.publicMedia(raw, today.exercises[0]!.media[0]!.key);
    assert.equal(m.contentType, "image/jpeg");
    assert.equal(await code(wc.publicMedia(raw, `${w.tenantId}/clinical_photo/2026/12/other`)), 404);
  });

  it("T05: capacity is exact under parallel bookings, extra patients wait in order, a cancellation promotes the first waitlisted", async () => {
    const grp = await wc.createGroup(w.tenantId, w.admin.jwt, { clinicId: w.clinicId, clinicianId: w.clinician.row.id, title: "Back class", startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), endsAt: new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString(), capacity: 2 });
    const pts = await Promise.all([1, 2, 3, 4].map((i) => prisma.patient.create({ data: { tenantId: w.tenantId, mrn: `G${i}-${suffix}`, firstNameEn: `P${i}`, lastNameEn: "G", gender: "F", phone: `+20100${i}${suffix.slice(-6)}` } })));
    const res = await Promise.all(pts.map((pt) => wc.book(w.tenantId, w.admin.jwt, grp.id, pt.id)));
    assert.equal(res.filter((r) => r.status === "BOOKED").length, 2);
    assert.equal(res.filter((r) => r.status === "WAITLISTED").length, 2);
    const g1 = await wc.group(w.tenantId, grp.id);
    assert.equal(g1.seatsLeft, 0);
    assert.deepEqual(g1.waitlist.map((x) => x.position), [1, 2]);
    assert.equal(await code(wc.book(w.tenantId, w.admin.jwt, grp.id, pts[0]!.id)), "ALREADY_BOOKED");
    const bookedPatient = g1.seats.find((s) => s.status === "BOOKED")!.patientId;
    const firstWaiting = g1.waitlist[0]!.patientId;
    const c = await wc.cancelSeat(w.tenantId, w.admin.jwt, grp.id, bookedPatient);
    assert.equal(c.promotedPatientId, firstWaiting);
    assert.equal(c.group.seatsTaken, 2);
    assert.equal(c.group.waitlist.length, 1);
    assert.equal(await code(wc.createGroup(w.tenantId, w.admin.jwt, { clinicId: w.clinicId, clinicianId: w.clinician.row.id, title: "Clash", startsAt: new Date(Date.now() + 2 * 86_400_000 + 600_000).toISOString(), endsAt: new Date(Date.now() + 2 * 86_400_000 + 4_000_000).toISOString(), capacity: 4 })), "CLINICIAN_BUSY");
  });

  it("T07 and T06: a session beyond the insurer's authorisation needs a self-pay acknowledgement; after discharge the letter shows the outcome change", async () => {
    await wc.addAuthorisation(w.tenantId, w.clinician.jwt, planId, { payerName: "Mock Insurer", authRef: "AUTH-1", authorisedSessions: 2 });
    await physio.addProgressNote(w.tenantId, w.clinician.jwt, planId, { subjective: "better" });
    const second = await physio.addProgressNote(w.tenantId, w.clinician.jwt, planId, { subjective: "better" });
    assert.equal(second.authorisation!.remaining, 1, "remaining before this session was counted");
    assert.equal(await code(physio.addProgressNote(w.tenantId, w.clinician.jwt, planId, { subjective: "third" })), "AUTHORISED_SESSIONS_EXCEEDED");
    assert.equal((await prisma.physioTreatmentPlan.findUniqueOrThrow({ where: { id: planId } })).sessionsCompleted, 2, "nothing recorded when refused");
    const third = await physio.addProgressNote(w.tenantId, w.clinician.jwt, planId, { subjective: "third", acknowledgeOverCap: true });
    assert.equal(third.authorisation!.overCap, true);
    assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: w.tenantId, action: "physio.session.over_authorised_cap" } }));
    assert.equal(await code(wc.dischargeLetter(w.tenantId, planId)), "PHYSIO_PLAN_NOT_DISCHARGED");
    await physio.discharge(w.tenantId, w.clinician.jwt, planId, "تحسن ملحوظ في الجلوس والانحناء");
    const letter = await wc.dischargeLetter(w.tenantId, planId);
    assert.equal(letter.referrer!.name, "Dr Ortho");
    assert.deepEqual(letter.sessions, { planned: 6, completed: 3 });
    assert.equal(letter.outcomes.find((o) => o.instrument === "PSFS")!.improvement, 4);
    // the bundled font has no Latin glyphs: names in English make the server PDF refuse (S17 licensed bilingual font needed), never a broken PDF
    assert.equal(await code(wc.dischargeLetterPdf(w.tenantId, planId)), "PDF_FONT_LATIN_MISSING");
    await prisma.physioReferral.updateMany({ where: { tenantId: w.tenantId }, data: { referringDoctorName: "د. أحمد" } });
    await prisma.clinic.update({ where: { id: w.clinicId }, data: { nameAr: "عيادة" } });
    await prisma.patient.update({ where: { id: w.patient.id }, data: { firstNameAr: "سارة", lastNameAr: "علي" } });
    await prisma.physioOutcomeScore.deleteMany({ where: { tenantId: w.tenantId } }); // instrument names in the table are Arabic, but keep the PDF minimal
    const pdf = await wc.dischargeLetterPdf(w.tenantId, planId);
    assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  });
});
