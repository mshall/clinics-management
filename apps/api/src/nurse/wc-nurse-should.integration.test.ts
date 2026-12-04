/**
 * Wave 2 SHOULD Nurse rows, real Postgres: N03 visit verification (coarse location, one-time code to the patient: 5 attempts, expiry, hash only stored;
 * signature), N07 open shift offers (verified nurses in zone; exactly one of several parallel accepts wins and gets the shift), N08 procedure checklists
 * (built-in drafts never run; agency template published by a manager, versioned on change; a run needs every item and the details; next change date).
 * A general clinic gets FEATURE_DISABLED for all of them.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PlanKey, UserRole, VerificationStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { buildKit, buildWorld, cleanup, seedVisit, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { LocalUploadBlobStorage } from "../storage/local-upload-blob.storage";
import { NurseWcShouldService } from "./nurse-wc-should.service";
import { ShiftService } from "./shift.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const uploadRoot = mkdtempSync(join(tmpdir(), "wc-should-"));
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(200, 3)]);
const code = async (x: Promise<unknown>) => {
  try {
    await x;
    return "OK";
  } catch (e) {
    const r = (e as { getResponse?: () => { code?: string } | string }).getResponse?.();
    return (typeof r === "object" && r?.code) || (e as { status?: number }).status || String(e);
  }
};

describe("wave 2 SHOULD Nurse rows: N03 verification, N07 shift offers, N08 checklists", () => {
  let w: World;
  let g: World;
  let svc: NurseWcShouldService;
  let gsvc: NurseWcShouldService;
  const sent: { toPhone: string; body: string }[] = [];
  const nurses: JwtUser[] = [];

  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}ws`, { edition: "NURSE", kind: "AGENCY", plan: PlanKey.NURSE_AGENCY });
    g = await buildWorld(prisma, `${suffix}wg`);
    const kit = await buildKit(prisma);
    const audit = new AuditService(p);
    const messaging = { queueMessage: async (_t: string, m: { toPhone: string; body: string }) => { sent.push(m); return { id: `m${sent.length}`, status: "QUEUED" }; } } as never;
    const entitlements = { isEntitled: async () => true } as never;
    svc = new NurseWcShouldService(p, audit, messaging, new ShiftService(p, kit.flags, entitlements, audit), new LocalUploadBlobStorage(uploadRoot), kit.flags);
    gsvc = svc;
    for (const i of [1, 2, 3]) {
      const u = await prisma.user.create({ data: { tenantId: w.tenantId, email: `n${i}.${suffix}@example.com`, passwordHash: "x", displayName: `Nurse ${i}`, role: UserRole.NURSE, profession: "NURSE" } });
      if (i < 3) await prisma.clinicianVerification.create({ data: { userId: u.id, tenantId: w.tenantId, status: VerificationStatus.VERIFIED, verifiedProfession: "NURSE", profession: "NURSE", syndicateNumber: `S-${i}-${suffix}`, documentKeys: [] } });
      await prisma.clinicianHomeSettings.create({ data: { tenantId: w.tenantId, clinicianId: u.id, acceptsHomeVisits: true, coverageDistrictIds: i === 2 ? ["maadi"] : ["nasr-city"] } });
      nurses.push({ userId: u.id, tenantId: w.tenantId, email: u.email, role: UserRole.NURSE, additionalRoles: [] } as unknown as JwtUser);
    }
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await cleanup(prisma, g.tenantId);
    rmSync(uploadRoot, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  it("a general clinic gets FEATURE_DISABLED for verification, offers and checklists", async () => {
    const r = await Promise.all([() => gsvc.verificationGet(g.tenantId, g.admin.jwt, "x"), () => gsvc.offersForMe(g.tenantId, g.clinician.jwt), () => gsvc.templates(g.tenantId)].map((f) => code(f())));
    assert.deepEqual(r, ["FEATURE_DISABLED", "FEATURE_DISABLED", "FEATURE_DISABLED"]);
  });

  it("N03: start and end with a coarse location; the code goes to the patient and only its hash is stored; 5 wrong tries lock it; signature works", async () => {
    const { appt } = await seedVisit(prisma, w, { start: new Date(Date.now() + 3_600_000) });
    const nurse = w.clinician.jwt;
    assert.equal(await code(svc.verificationEnd(w.tenantId, nurse, appt.id, { method: "CODE" })), "VERIFICATION_NOT_STARTED");
    const s = await svc.verificationStart(w.tenantId, nurse, appt.id, { lat: 30.062612, lng: 31.321912 });
    assert.deepEqual(s.start, { lat: 30.06, lng: 31.32 }, "about 1 km, never the exact door");
    assert.equal(await code(svc.verificationStart(w.tenantId, w.other.jwt, appt.id, {})), 403);
    const e = await svc.verificationEnd(w.tenantId, nurse, appt.id, { method: "CODE", lat: 30.0627, lng: 31.3219 });
    assert.equal(e.status, "PENDING");
    const msg = sent.at(-1)!;
    const raw = /(\d{6})/.exec(msg.body)![1]!;
    assert.doesNotMatch(msg.body, /Test|Patient|visit|wound|nurse/i, "the message carries the code only");
    const row = await prisma.visitVerification.findUniqueOrThrow({ where: { appointmentId: appt.id } });
    assert.notEqual(row.codeHash, raw);
    const wrong = raw === "000000" ? "111111" : "000000";
    assert.equal(await code(svc.verificationConfirmCode(w.tenantId, nurse, appt.id, wrong)), "WRONG_CODE");
    const ok = await svc.verificationConfirmCode(w.tenantId, nurse, appt.id, raw);
    assert.equal(ok.status, "CONFIRMED");
    assert.equal(ok.confirmedByRole, "PATIENT");

    const { appt: appt2 } = await seedVisit(prisma, w, { start: new Date(Date.now() + 7_200_000) });
    await svc.verificationStart(w.tenantId, nurse, appt2.id, {});
    await svc.verificationEnd(w.tenantId, nurse, appt2.id, { method: "CODE" });
    const tries = [];
    for (let i = 0; i < 6; i++) tries.push(await code(svc.verificationConfirmCode(w.tenantId, nurse, appt2.id, "999999x")));
    assert.deepEqual(tries, ["WRONG_CODE", "WRONG_CODE", "WRONG_CODE", "WRONG_CODE", "WRONG_CODE", "TOO_MANY_ATTEMPTS"]);
    // a fresh end with a signature instead
    await svc.verificationEnd(w.tenantId, nurse, appt2.id, { method: "SIGNATURE" });
    const sig = await svc.verificationSignature(w.tenantId, nurse, appt2.id, { role: "FAMILY", name: "Daughter" }, { buffer: PNG });
    assert.equal(sig.status, "CONFIRMED");
    assert.equal(sig.signature, true);
    assert.equal(sig.confirmedByRole, "FAMILY");
  });

  it("N07: verified nurses in the zone see the offer; of three parallel accepts exactly one wins and gets the shift; unverified and out-of-zone refused", async () => {
    assert.equal(await code(svc.offerCreate(w.tenantId, nurses[0]!, { patientId: w.patient.id, startsAt: new Date(Date.now() + 86_400_000).toISOString(), durationHours: 12 })), "MANAGER_REQUIRED");
    const o = await svc.offerCreate(w.tenantId, w.admin.jwt, { patientId: w.patient.id, startsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(), durationHours: 12, zone: "nasr-city", note: "Night shift" });
    assert.equal((await svc.offersForMe(w.tenantId, nurses[0]!)).items.length, 1);
    assert.equal((await svc.offersForMe(w.tenantId, nurses[1]!)).items.length, 0, "out of zone");
    assert.equal(await code(svc.offerAccept(w.tenantId, nurses[2]!, o.id)), "NURSE_NOT_VERIFIED");
    assert.equal(await code(svc.offerAccept(w.tenantId, nurses[1]!, o.id)), "OUT_OF_ZONE");
    const open = await svc.offerCreate(w.tenantId, w.admin.jwt, { patientId: w.patient.id, startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), durationHours: 8 });
    const results = await Promise.all([svc.offerAccept(w.tenantId, nurses[0]!, open.id), svc.offerAccept(w.tenantId, nurses[1]!, open.id), svc.offerAccept(w.tenantId, nurses[0]!, open.id)].map(code));
    assert.equal(results.filter((r) => r === "OK").length, 1);
    assert.ok(results.filter((r) => r !== "OK").every((r) => r === "OFFER_TAKEN"));
    const row = await prisma.shiftOffer.findUniqueOrThrow({ where: { id: open.id } });
    assert.equal(row.status, "ACCEPTED");
    assert.equal(await prisma.shiftBooking.count({ where: { tenantId: w.tenantId, id: row.shiftBookingId! } }), 1);
    assert.equal(await prisma.shiftBooking.count({ where: { tenantId: w.tenantId, startsAt: row.startsAt } }), 1, "one shift booked");
    await svc.offerCancel(w.tenantId, w.admin.jwt, o.id);
    assert.equal(await code(svc.offerAccept(w.tenantId, nurses[0]!, o.id)), "OFFER_TAKEN");
  });

  it("N08: drafts are never run; a manager publishes the agency's template; a run needs every item and the details and gives the next change date; a change makes a new version", async () => {
    const drafts = svc.checklistDrafts();
    assert.equal(drafts.cmoReviewed, false);
    const d = drafts.items.find((x) => x.procedure === "URINARY_CATHETER")!;
    assert.equal(await code(svc.templateSave(w.tenantId, w.clinician.jwt, null, { procedure: d.procedure, titleEn: d.title.en, titleAr: d.title.ar, items: d.items })), "MANAGER_REQUIRED");
    const tpl = await svc.templateSave(w.tenantId, w.admin.jwt, null, { procedure: d.procedure, titleEn: d.title.en, titleAr: d.title.ar, items: d.items, fields: d.fields, nextDueDays: d.nextDueDays, copiedFrom: "builtin:URINARY_CATHETER" });
    const answers = d.items.map(() => ({ done: true }));
    assert.equal(await code(svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: answers, details: { size: 14, balloonMl: 10 } })), "TEMPLATE_NOT_PUBLISHED");
    await svc.templatePublish(w.tenantId, w.admin.jwt, tpl.id);
    assert.equal(await code(svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: answers.slice(1), details: { size: 14, balloonMl: 10 } })), 400);
    assert.equal(await code(svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: [{ done: false }, ...answers.slice(1)], details: { size: 14, balloonMl: 10 } })), "ITEM_NOT_DONE_WITHOUT_NOTE");
    assert.equal(await code(svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: answers, details: { size: 14 } })), 400);
    const run = await svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: answers, details: { size: 14, balloonMl: 10 }, clientRef: `ck-${suffix}` });
    assert.equal(run.templateVersion, 1);
    assert.ok(run.nextDueOn && Math.round((run.nextDueOn.getTime() - Date.now()) / 86_400_000) >= 27);
    assert.equal((await svc.runChecklist(w.tenantId, w.clinician.jwt, { templateId: tpl.id, patientId: w.patient.id, items: answers, details: { size: 14, balloonMl: 10 }, clientRef: `ck-${suffix}` })).id, run.id);
    const hist = await svc.checklistHistory(w.tenantId, w.patient.id);
    assert.equal(hist.due.length, 1);
    assert.equal(hist.due[0]!.overdue, false);
    const v2 = await svc.templateSave(w.tenantId, w.admin.jwt, tpl.id, { procedure: d.procedure, titleEn: d.title.en, titleAr: d.title.ar, items: [...d.items, { en: "Family shown how to empty the bag", ar: "تعليم الأسرة تفريغ الكيس" }], fields: d.fields, nextDueDays: 28 });
    assert.equal(v2.version, 2);
    assert.equal(v2.status, "DRAFT", "a change to a published checklist must be published again");
  });

  it("N10: a photo of the doctor's paper order is attached (type sniffed, stored outside the database); the agency timesheet CSV has staff only, no patient data", async () => {
    const o = await prisma.doctorOrder.create({ data: { tenantId: w.tenantId, patientId: w.patient.id, source: "PHOTO_UPLOAD", prescriberName: "Dr Paper", orderedOn: new Date(), expiresOn: new Date(Date.now() + 30 * 86_400_000), linesJson: [] } });
    const shared = await prisma.doctorOrder.create({ data: { tenantId: w.tenantId, patientId: w.patient.id, source: "SHARED_KIORLY", prescriberName: "Dr Shared", orderedOn: new Date(), expiresOn: new Date(Date.now() + 30 * 86_400_000), linesJson: [], externalRef: `ext-${suffix}` } });
    const r = await svc.orderPhoto(w.tenantId, w.clinician.jwt, o.id, { buffer: PNG });
    assert.equal(r.contentType, "image/png");
    assert.equal(await code(svc.orderPhoto(w.tenantId, w.clinician.jwt, shared.id, { buffer: PNG })), "NOT_A_PAPER_ORDER");
    assert.equal(await code(svc.orderPhoto(w.tenantId, w.clinician.jwt, o.id, { buffer: Buffer.from("plain text") })), "UNSUPPORTED_FILE_TYPE");
    const chunks: Buffer[] = [];
    for await (const c of await svc.orderPhotoRead(w.tenantId, o.id)) chunks.push(c as Buffer);
    assert.deepEqual(Buffer.concat(chunks), PNG);

    const start = new Date(); start.setUTCDate(1); start.setUTCHours(8, 0, 0, 0);
    await prisma.shiftBooking.create({ data: { tenantId: w.tenantId, patientId: w.patient.id, nurseId: nurses[0]!.userId, startsAt: start, endsAt: new Date(start.getTime() + 8 * 3_600_000), durationHours: 8, status: "COMPLETED", checkInAt: start, checkOutAt: new Date(start.getTime() + 7.5 * 3_600_000) } });
    const month = start.toISOString().slice(0, 7);
    assert.equal(await code(svc.timesheet(w.tenantId, nurses[0]!, month)), "MANAGER_REQUIRED");
    assert.equal(await code(svc.timesheet(g.tenantId, g.admin.jwt, month)), "NURSE_EDITION_REQUIRED");
    const csv = await svc.timesheet(w.tenantId, w.admin.jwt, month);
    assert.match(csv, /^nurse,date,start,end,planned_hours,worked_hours/);
    assert.match(csv, /Nurse 1,.*,8,7\.5/);
    assert.doesNotMatch(csv, /Test|Patient|nasr-city|Example St/, "no patient names or addresses");
  });

  it("S25: the dispatcher gets a suggested order of the day's visits per nurse (estimated travel; nothing changed); visits without a location are listed", async () => {
    const day = new Date(Date.now() + 5 * 86_400_000);
    day.setUTCHours(7, 0, 0, 0);
    const at = (h: number) => new Date(day.getTime() + h * 3_600_000);
    const { visit: v1 } = await seedVisit(prisma, w, { start: at(1), address: { district: "nasr-city", line1: "A", lat: 30.06, lng: 31.33 } as never });
    const { visit: v2 } = await seedVisit(prisma, w, { start: at(3), address: { district: "nasr-city", line1: "B", lat: 30.07, lng: 31.35 } as never });
    const { visit: v3 } = await seedVisit(prisma, w, { start: at(5), address: { district: "maadi", line1: "C" } });
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(day);
    assert.equal(await code(svc.routePlan(w.tenantId, nurses[0]!, date)), "DISPATCHER_REQUIRED");
    assert.equal(await code(svc.routePlan(g.tenantId, g.admin.jwt, date)), "FEATURE_DISABLED");
    const plan = await svc.routePlan(w.tenantId, w.admin.jwt, date);
    assert.equal(plan.basis, "ESTIMATED");
    const r = plan.routes.find((x) => x.nurseId === w.clinician.row.id)!;
    assert.deepEqual(r.visits.map((x) => x.visitId), [v1.id, v2.id]);
    assert.ok(plan.unassigned.some((u) => u.stopRef === v3.id && u.reason === "NO_LOCATION"));
    assert.equal((await prisma.homeVisit.findUniqueOrThrow({ where: { id: v1.id } })).plannedStartsAt.getTime(), at(1).getTime(), "nothing is moved");
  });
});

