import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { after, before, describe, it } from "node:test";
import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException, HttpException, NotFoundException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { Gender, UserRole, VerificationStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { marketplaceCanonicalString, sha256BodyHex, signMarketplaceRequest } from "../marketplace/marketplace-hmac";
import { RecordShareService } from "../marketplace/record-share.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import type { UploadBlobStorage } from "../storage/upload-blob.storage";
import { LabExternalOrdersService } from "./lab-external-orders.service";
import { LabIntakeGuard, LAB_INTAKE_LIMITS } from "./lab-intake.guard";
import { labPdfToken } from "./lab-order-pdf";
import type { LabSnapshotContent } from "./lab-order-snapshot";
import { LabOrdersService } from "./lab-orders.service";
import { LabPolicyAdminService } from "./lab-policy-admin.service";

const stamp = Date.now();
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const audit = new AuditService(p);
const orders = new LabOrdersService(p, audit, new RecordShareService(p), new OutboxEventService(p));
const mem = new Map<string, Buffer>();
const blobs: UploadBlobStorage = {
  put: async (_k, key, body) => void mem.set(key, body),
  assertExists: async (_k, key) => { if (!mem.has(key)) throw new Error("missing"); },
  getReadStream: async (_k, key) => Readable.from(mem.get(key) ?? Buffer.alloc(0)),
  deleteObject: async (_k, key) => void mem.delete(key),
};
const ext = new LabExternalOrdersService(p, audit, orders, blobs);
const policyAdmin = new LabPolicyAdminService(p, audit);
const guard = new LabIntakeGuard(p);

type T = { id: string; clinicId: string; patientId: string; doc: JwtUser; docId: string; other: JwtUser; otherId: string; supervisor: JwtUser; owner: JwtUser; unverified: JwtUser; catGlu: string; catCbc: string };
const code = (e: unknown) => JSON.stringify((e as { getResponse?: () => unknown }).getResponse?.() ?? String(e));
const hasCode = (c: string) => (e: unknown) => code(e).includes(c);

async function makeTenant(tag: string): Promise<T> {
  const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
  const id = (await prisma.tenant.create({ data: { name: `LABFU ${tag} ${stamp}`, marketId: market.id, deploymentCell: "frankfurt", baseCurrency: "EGP" } })).id;
  const clinicId = (await prisma.clinic.create({ data: { tenantId: id, nameEn: `FU Clinic ${tag}`, nameAr: "عيادة", addressEn: "x", addressAr: "ا", country: "EG", city: "Cairo", locationUrl: "https://maps.example/x", timezone: "Africa/Cairo", phone: `2011${stamp % 10000000}${tag.length}`, email: `labfu.${tag}.${stamp}@example.com`, licenseNumber: `EG-FU-${tag}-${stamp}`, defaultCurrency: "EGP" } })).id;
  const patientId = (await prisma.patient.create({ data: { tenantId: id, mrn: `FU-${tag}-${stamp}`, firstNameEn: "Synthetic", lastNameEn: `Followup${tag}`, gender: Gender.F, phone: `2013${String(stamp).slice(-8)}`, homeBranchId: clinicId, nationalId: `2900101456${tag === "A" ? "111" : "222"}` } })).id;
  const mk = (suffix: string, role: UserRole) => prisma.user.create({ data: { tenantId: id, email: `fu-${tag}-${suffix}-${stamp}@example.test`, passwordHash: "x", displayName: `Dr ${suffix} ${tag}`, role, profession: "PHYSICIAN" } });
  const d = await mk("one", UserRole.PHYSICIAN);
  const o = await mk("two", UserRole.PHYSICIAN);
  const s = await mk("sup", UserRole.GROUP_SUPERVISOR);
  const w = await mk("owner", UserRole.GROUP_ADMIN);
  const u = await mk("unver", UserRole.PHYSICIAN);
  const ju = (x: { id: string; role: UserRole; email: string }, owner = false) => ({ userId: x.id, tenantId: id, role: x.role, email: x.email, ...(owner ? { isTenantOwner: true } : {}) }) as JwtUser;
  for (const x of [d, o]) await prisma.clinicianVerification.create({ data: { userId: x.id, tenantId: id, status: VerificationStatus.VERIFIED, verifiedProfession: "PHYSICIAN", nextReverifyAt: new Date(Date.now() + 86_400_000 * 90), verifiedAt: new Date(), syndicateNumber: `SYN-${tag}-${x.id.slice(-4)}` } });
  const catGlu = (await prisma.serviceCatalogItem.create({ data: { tenantId: id, code: "GLU", nameEn: "Glucose fasting", nameAr: "سكر صائم", category: "LAB" } })).id;
  const catCbc = (await prisma.serviceCatalogItem.create({ data: { tenantId: id, code: "CBC", nameEn: "Complete blood count", nameAr: "صورة دم", category: "LAB" } })).id;
  return { id, clinicId, patientId, doc: ju(d), docId: d.id, other: ju(o), otherId: o.id, supervisor: ju(s), owner: ju(w, true), unverified: ju(u), catGlu, catCbc };
}
const grantConsent = (t: T, granted = true) => prisma.patientRecordShareConsent.upsert({ where: { patientId_scope: { patientId: t.patientId, scope: "LAB_RESULTS" } }, create: { tenantId: t.id, patientId: t.patientId, scope: "LAB_RESULTS", granted, source: "test" }, update: { granted, revokedAt: granted ? null : new Date() } });
const events = (t: T, type: string) => prisma.outboxEvent.findMany({ where: { tenantId: t.id, type }, orderBy: { createdAt: "asc" } });
const closeAll = (t: T) => prisma.clinicalOrder.updateMany({ where: { tenantId: t.id }, data: { status: "CANCELLED", labDocStatus: null } });

type Vis = { status?: "SCHEDULED" | "WAITING" | "ACTIVE" | "ENDED" | "CANCELLED" | "MISSED"; attendedAt?: Date | null; endedAt?: Date | null; clinician?: string; encounter?: boolean; video?: boolean };
async function visit(t: T, o: Vis = {}) {
  const clinician = o.clinician ?? t.docId;
  const appt = await prisma.appointment.create({ data: { tenantId: t.id, clinicId: t.clinicId, patientId: t.patientId, clinicianId: clinician, startsAt: new Date(), serviceLocation: o.video === false ? "IN_CLINIC" : "VIDEO" } });
  const session = o.video === false ? null : await prisma.telehealthSession.create({ data: { tenantId: t.id, clinicId: t.clinicId, appointmentId: appt.id, patientId: t.patientId, clinicianUserId: clinician, status: o.status ?? "ACTIVE", attendedAt: o.attendedAt ?? null, endedAt: o.endedAt ?? null } });
  const enc = o.encounter === false ? null : await prisma.encounter.create({ data: { tenantId: t.id, clinicId: t.clinicId, patientId: t.patientId, clinicianId: clinician, visitType: o.video === false ? "IN_PERSON" : "TELEHEALTH", appointmentId: appt.id } });
  return { appt, session, enc };
}
const snapOf = async (orderId: string, version = 1) => { const s = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId, version } }); return { row: s, content: JSON.parse(s.canonicalJson) as LabSnapshotContent }; };

describe("L-P1-1 follow-ups: telemedicine, external orders, restricted-test admin, order PDF (real database)", () => {
  let A: T;
  let B: T;
  const partnerKey = `kt_${stamp}`;
  const secret = `integration-secret-${stamp}-0123456789`;
  before(async () => {
    await prisma.$connect();
    A = await makeTenant("A");
    B = await makeTenant("B");
    await grantConsent(A);
    await grantConsent(B);
    await prisma.labTestMapping.create({ data: { tenantId: A.id, catalogItemId: A.catGlu, loincNum: "2345-7", labTestCode: "GLU-F", specimenType: "Serum", fasting: true, provenance: "MANUAL", source: "test fixture" } });
    process.env.LAB_INTAKE_PARTNERS = `${partnerKey}:${secret}:${A.id}`;
    process.env.LAB_PDF_TOKEN_SECRET = `pdf-test-secret-${stamp}-0123456789`;
  });
  after(async () => {
    delete process.env.LAB_INTAKE_PARTNERS;
    delete process.env.LAB_PDF_TOKEN_SECRET;
    for (const t of [A, B]) {
      if (!t) continue;
      await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" DISABLE TRIGGER "LabOrderSnapshot_immutable"`).catch(() => undefined);
      for (const m of ["externalLabClaimCode", "externalLabOrder", "labInboundEvent", "labCriticalAlert", "labResultValue", "labResultImport", "labOrderVerificationToken", "labOrderSnapshot", "outboxEvent", "auditLog", "patientRecordShareConsent", "labTestPolicy", "labTestMapping", "telehealthSession", "encounter"] as const) {
        await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      }
      await prisma.clinicalOrderItem.deleteMany({ where: { order: { tenantId: t.id } } }).catch(() => undefined);
      await prisma.clinicalOrder.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.serviceCatalogItem.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.clinicianVerification.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.appointment.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.patient.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.clinic.deleteMany({ where: { tenantId: t.id } }).catch(() => undefined);
      await prisma.tenant.delete({ where: { id: t.id } }).catch(() => undefined);
    }
    await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" ENABLE TRIGGER "LabOrderSnapshot_immutable"`).catch(() => undefined);
    await prisma.$executeRawUnsafe(`DELETE FROM "MarketplaceNonce" WHERE "clientId" LIKE $1`, `labintake:${partnerKey}%`).catch(() => undefined);
    await prisma.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'labext:%' OR "key" LIKE 'labint:%'`).catch(() => undefined);
    await prisma.$disconnect();
  });

  // ───────────────────────── 1. telemedicine ─────────────────────────
  describe("telemedicine lab orders", () => {
    it("a doctor drafts from a live video visit: patient, clinic and encounter come from the visit, never from the request", async () => {
      const v = await visit(A);
      const o = await orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ catalogItemId: A.catGlu }], ...({ patientId: "someone-else", clinicId: "other-clinic", encounterId: "other-enc" } as object) } as never);
      assert.deepEqual([o.patientId, o.clinicId, o.encounterId, o.labOrigin, o.telehealthSessionId], [A.patientId, A.clinicId, v.enc!.id, "TELEMEDICINE", v.session!.id]);
      assert.equal(o.status, "DRAFT");
      assert.equal(o.items.length, 1);
    });
    it("only the visit's doctor (or a supervisor) can order from it; the visit must be a video visit with an encounter in this organisation", async () => {
      const v = await visit(A);
      await assert.rejects(() => orders.createTelehealthDraft(A.id, A.other, v.appt.id, { tests: [{ nameEn: "Glucose" }] }), (e) => e instanceof ForbiddenException && hasCode("LAB_TELEHEALTH_NOT_VISIT_DOCTOR")(e));
      const sup = await orders.createTelehealthDraft(A.id, A.supervisor, v.appt.id, { tests: [{ nameEn: "Glucose" }] });
      assert.equal(sup.labOrigin, "TELEMEDICINE");
      const inPerson = await visit(A, { video: false });
      await assert.rejects(() => orders.createTelehealthDraft(A.id, A.doc, inPerson.appt.id, { tests: [{ nameEn: "Glucose" }] }), (e) => e instanceof UnprocessableEntityException && hasCode("LAB_NOT_A_TELEHEALTH_VISIT")(e));
      const noEnc = await visit(A, { encounter: false });
      await assert.rejects(() => orders.createTelehealthDraft(A.id, A.doc, noEnc.appt.id, { tests: [{ nameEn: "Glucose" }] }), (e) => e instanceof ConflictException && hasCode("LAB_TELEHEALTH_NO_ENCOUNTER")(e));
      await assert.rejects(() => orders.createTelehealthDraft(B.id, B.doc, v.appt.id, { tests: [{ nameEn: "Glucose" }] }), NotFoundException, "another organisation cannot see the visit");
      await assert.rejects(() => orders.createTelehealthDraft(A.id, A.doc, "no-such-appointment", { tests: [{ nameEn: "Glucose" }] }), NotFoundException);
    });
    it("a visit that did not happen, or ended too long ago, cannot order; the ordinary draft route cannot bypass this", async () => {
      for (const st of ["SCHEDULED", "WAITING", "CANCELLED", "MISSED"] as const) {
        const v = await visit(A, { status: st });
        await assert.rejects(() => orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ nameEn: "Glucose" }] }), hasCode("LAB_TELEHEALTH_VISIT_NOT_HELD"), st);
        await assert.rejects(() => orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, encounterId: v.enc!.id, tests: [{ nameEn: "Glucose" }] }), hasCode("LAB_TELEHEALTH_VISIT_NOT_HELD"), `${st} through the plain route`);
      }
      const old = await visit(A, { status: "ENDED", attendedAt: new Date(Date.now() - 100 * 3_600_000), endedAt: new Date(Date.now() - 80 * 3_600_000) });
      await assert.rejects(() => orders.createTelehealthDraft(A.id, A.doc, old.appt.id, { tests: [{ nameEn: "Glucose" }] }), hasCode("LAB_TELEHEALTH_VISIT_NOT_HELD"));
      const fresh = await visit(A, { status: "ENDED", attendedAt: new Date(Date.now() - 2 * 3_600_000), endedAt: new Date(Date.now() - 3_600_000) });
      assert.equal((await orders.createTelehealthDraft(A.id, A.doc, fresh.appt.id, { tests: [{ nameEn: "Glucose" }] })).labOrigin, "TELEMEDICINE");
      // the plain route on a video encounter is tagged and checked exactly the same way
      const live = await visit(A);
      assert.equal((await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, encounterId: live.enc!.id, tests: [{ nameEn: "Glucose" }] })).labOrigin, "TELEMEDICINE");
      await assert.rejects(() => orders.createDraft(A.id, A.other, { clinicId: A.clinicId, patientId: A.patientId, encounterId: live.enc!.id, tests: [{ nameEn: "Glucose" }] }), hasCode("LAB_TELEHEALTH_NOT_VISIT_DOCTOR"));
      await assert.rejects(() => orders.createDraft(A.id, A.doc, { clinicId: B.clinicId, patientId: A.patientId, encounterId: live.enc!.id, tests: [{ nameEn: "Glucose" }] }), NotFoundException, "a clinic of another organisation");
      await closeAll(A);
    });
    it("issuing from a visit uses the SAME gate, consent, restricted-test policy and duplicate rules as in person, and records the visit inside the immutable snapshot", async () => {
      await closeAll(A);
      const v = await visit(A);
      const o = await orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ catalogItemId: A.catGlu }], priority: "ROUTINE" });
      await grantConsent(A, false);
      await assert.rejects(() => orders.issue(A.id, A.doc, o.id), (e) => e instanceof ConflictException && hasCode("LAB_ORDER_NO_CONSENT")(e));
      await grantConsent(A, true);
      // the unverified doctor is the visit's doctor here: the prescriber gate (ENFORCE by default) still refuses
      const v2 = await visit(A, { clinician: A.unverified.userId });
      const o2 = await orders.createTelehealthDraft(A.id, A.unverified, v2.appt.id, { tests: [{ nameEn: "Hemoglobin" }] });
      await assert.rejects(() => orders.issue(A.id, A.unverified, o2.id), (e) => e instanceof ForbiddenException && hasCode("PRACTITIONER_NOT_VERIFIED")(e));
      assert.equal(await prisma.labOrderSnapshot.count({ where: { orderId: o2.id } }), 0);
      // restricted tests are refused the same way
      const blocked = await prisma.labTestPolicy.findFirstOrThrow({ where: { tenantId: null, effect: "BLOCK", active: true, matchKind: "NAME" } });
      const o3 = await orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ nameEn: `${blocked.matchValue} test` }] });
      await assert.rejects(() => orders.issue(A.id, A.doc, o3.id), (e) => e instanceof UnprocessableEntityException && hasCode("LAB_TEST_RESTRICTED")(e));
      // the happy path
      const r = await orders.issue(A.id, A.doc, o.id);
      assert.equal(r.version, 1);
      const { content, row } = await snapOf(o.id);
      assert.deepEqual(content.visit, { type: "TELEMEDICINE", sessionId: v.session!.id, appointmentId: v.appt.id });
      assert.equal(content.patient.ref, A.patientId);
      assert.equal(row.trustLevel, "PLATFORM_ATTESTED");
      assert.equal(row.prescriberVerification, "VERIFIED");
      assert.equal((await events(A, "LabOrderIssued")).filter((e) => (e.payload as { labOrderId: string }).labOrderId === o.id).length, 1);
      // duplicate detection still applies across routes
      const v3 = await visit(A);
      const dup = await orders.createTelehealthDraft(A.id, A.doc, v3.appt.id, { tests: [{ catalogItemId: A.catGlu }] });
      await assert.rejects(() => orders.issue(A.id, A.doc, dup.id), (e) => e instanceof ConflictException && hasCode("LAB_ORDER_DUPLICATE")(e));
      // the visit ended long ago after the draft was made: issuing re-checks the visit and refuses
      await prisma.telehealthSession.update({ where: { id: v3.session!.id }, data: { status: "ENDED", attendedAt: new Date(Date.now() - 200 * 3_600_000), endedAt: new Date(Date.now() - 100 * 3_600_000) } });
      await assert.rejects(() => orders.issue(A.id, A.doc, dup.id, { acknowledgeDuplicates: true }), hasCode("LAB_TELEHEALTH_VISIT_NOT_HELD"));
      assert.equal(await prisma.labOrderSnapshot.count({ where: { orderId: dup.id } }), 0);
    });
    it("amend keeps the visit in version 2 (new digest, old token revoked); an in-person order's snapshot has no visit key", async () => {
      await closeAll(A);
      const v = await visit(A);
      const o = await orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ nameEn: "Urea" }] });
      await orders.issue(A.id, A.doc, o.id);
      const a = await orders.amend(A.id, A.doc, o.id, { tests: [{ nameEn: "Urea" }, { nameEn: "Creatinine" }] });
      assert.equal(a.version, 2);
      const s1 = await snapOf(o.id, 1);
      const s2 = await snapOf(o.id, 2);
      assert.deepEqual(s2.content.visit, s1.content.visit);
      assert.notEqual(s1.row.digestSha256, s2.row.digestSha256);
      assert.equal(s2.row.previousSnapshotId, s1.row.id);
      assert.equal(await prisma.labOrderVerificationToken.count({ where: { orderId: o.id, revokedAt: null } }), 1);
      const plain = await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, tests: [{ nameEn: "Ferritin" }] });
      await orders.issue(A.id, A.doc, plain.id);
      assert.equal("visit" in (await snapOf(plain.id)).content, false);
      assert.equal((await prisma.clinicalOrder.findUniqueOrThrow({ where: { id: plain.id } })).labOrigin, null);
    });
  });

  // ───────────────────────── 5. PDF ─────────────────────────
  describe("order PDF with the immutable hash and a verification QR", () => {
    it("prints only an issued, intact, unexpired order; the QR token verifies the same digest; printing twice mints nothing new; audited", async () => {
      await closeAll(A);
      const o = await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, tests: [{ catalogItemId: A.catGlu }, { nameEn: "TSH" }] });
      await assert.rejects(() => orders.pdf(A.id, A.doc, o.id), (e) => e instanceof ConflictException && hasCode("LAB_ORDER_NOT_ISSUED")(e));
      await orders.issue(A.id, A.doc, o.id);
      const before = await prisma.labOrderVerificationToken.count({ where: { orderId: o.id } });
      const r1 = await orders.pdf(A.id, A.doc, o.id);
      assert.equal(r1.pdf.subarray(0, 5).toString("latin1"), "%PDF-");
      assert.ok(r1.pdf.length > 2000);
      assert.match(r1.filename, /^lab-order-\d{4}-\d{2}-\d{2}-v1\.pdf$/);
      const snap = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: o.id } });
      assert.equal(r1.digestSha256, snap.digestSha256);
      const r2 = await orders.pdf(A.id, A.supervisor, o.id);
      assert.equal(r2.digestSha256, r1.digestSha256);
      assert.equal(await prisma.labOrderVerificationToken.count({ where: { orderId: o.id } }), before + 1, "one extra token for the PDF, however often it is printed");
      const qrToken = labPdfToken(snap.id)!;
      const pub = await orders.verifyPublic(qrToken);
      assert.equal(pub.status, "VALID");
      assert.equal(pub.digestShort, snap.digestSha256.slice(0, 12));
      assert.match(pub.trustNote, /not a legal signature/);
      assert.equal(await prisma.auditLog.count({ where: { tenantId: A.id, resourceId: o.id, action: "LAB_ORDER_PDF_PRINTED" } }), 2);
      await assert.rejects(() => orders.pdf(A.id, A.doc, "nope"), NotFoundException);
      await assert.rejects(() => orders.pdf(B.id, B.doc, o.id), NotFoundException, "another organisation");
    });
    it("amending revokes the old QR for real and the new version prints its own; cancelling stops printing and the QR says cancelled", async () => {
      const o = (await prisma.clinicalOrder.findFirstOrThrow({ where: { tenantId: A.id, labDocStatus: "ISSUED", items: { some: { nameEn: "TSH" } } } }));
      const v1 = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: o.id, version: 1 } });
      await orders.amend(A.id, A.doc, o.id, { tests: [{ nameEn: "TSH" }, { nameEn: "Free T4" }] });
      assert.equal((await orders.verifyPublic(labPdfToken(v1.id)!)).status, "SUPERSEDED");
      const r = await orders.pdf(A.id, A.doc, o.id);
      assert.match(r.filename, /-v2\.pdf$/);
      assert.notEqual(r.digestSha256, v1.digestSha256);
      const v2 = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: o.id, version: 2 } });
      assert.equal((await orders.verifyPublic(labPdfToken(v2.id)!)).status, "VALID");
      await orders.cancel(A.id, A.doc, o.id, { reasonCode: "CLINICAL_CHANGE", reason: "No longer needed" });
      await assert.rejects(() => orders.pdf(A.id, A.doc, o.id), hasCode("LAB_ORDER_NOT_ISSUED"));
      assert.equal((await orders.verifyPublic(labPdfToken(v2.id)!)).status, "CANCELLED");
    });
    it("a tampered snapshot never prints; an expired order never prints; with no secret configured nothing prints", async () => {
      await closeAll(A);
      const o = await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, tests: [{ nameEn: "Vitamin D" }] });
      await orders.issue(A.id, A.doc, o.id);
      const snap = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: o.id } });
      await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" DISABLE TRIGGER "LabOrderSnapshot_immutable"`);
      try {
        await prisma.labOrderSnapshot.update({ where: { id: snap.id }, data: { canonicalJson: snap.canonicalJson.replace("Vitamin D", "Vitamin X") } });
        await assert.rejects(() => orders.pdf(A.id, A.doc, o.id), hasCode("LAB_ORDER_INTEGRITY"));
        await prisma.labOrderSnapshot.update({ where: { id: snap.id }, data: { canonicalJson: snap.canonicalJson, validUntil: new Date(Date.now() - 1000) } });
        await assert.rejects(() => orders.pdf(A.id, A.doc, o.id), hasCode("LAB_ORDER_EXPIRED"));
        await prisma.labOrderSnapshot.update({ where: { id: snap.id }, data: { validUntil: snap.validUntil } });
      } finally {
        await prisma.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" ENABLE TRIGGER "LabOrderSnapshot_immutable"`);
      }
      const keep = { a: process.env.LAB_PDF_TOKEN_SECRET, b: process.env.JWT_SECRET };
      delete process.env.LAB_PDF_TOKEN_SECRET;
      delete process.env.JWT_SECRET;
      try {
        await assert.rejects(() => orders.pdf(A.id, A.doc, o.id), (e) => hasCode("LAB_PDF_NOT_CONFIGURED")(e));
      } finally {
        process.env.LAB_PDF_TOKEN_SECRET = keep.a;
        if (keep.b) process.env.JWT_SECRET = keep.b;
      }
      assert.ok((await orders.pdf(A.id, A.doc, o.id)).pdf.length > 2000);
    });
  });

  // ───────────────────────── 4. restricted-test list admin ─────────────────────────
  describe("restricted-test list and policy (organisation admin)", () => {
    it("overview shows the platform rows read-only, the organisation's own rows editable and the gate mode (changed by the platform only)", async () => {
      const ov = await policyAdmin.overview(A.id);
      assert.equal(ov.gate.mode, "ENFORCE");
      assert.equal(ov.gate.changedBy, "PLATFORM");
      assert.equal(ov.validity.defaultDays >= 1, true);
      assert.ok(ov.rules.filter((r) => r.scope === "PLATFORM").length >= 6);
      assert.ok(ov.rules.filter((r) => r.scope === "PLATFORM").every((r) => r.editable === false));
    });
    it("a treating doctor cannot change the list; a supervisor can ADD a block (stricter) with an audit trail; values are validated", async () => {
      await assert.rejects(() => policyAdmin.add(A.id, A.doc, { matchKind: "NAME", matchValue: "Zzz Special Marker", classification: "RESTRICTED", effect: "BLOCK", reason: "Needs counselling" }), hasCode("LAB_POLICY_ADMIN_ONLY"));
      const r = await policyAdmin.add(A.id, A.supervisor, { matchKind: "NAME", matchValue: "Zzz Special Marker", classification: "RESTRICTED", effect: "BLOCK", reason: "Needs counselling" });
      assert.equal(r.tenantId, A.id);
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.id, action: "LAB_POLICY_BLOCK_ADDED", resourceId: r.id } }));
      await assert.rejects(() => policyAdmin.add(A.id, A.supervisor, { matchKind: "NAME", matchValue: "zzz special marker", classification: "RESTRICTED", effect: "BLOCK", reason: "again" }), (e) => e instanceof ConflictException && hasCode("LAB_POLICY_DUPLICATE")(e));
      await assert.rejects(() => policyAdmin.add(A.id, A.supervisor, { matchKind: "LOINC", matchValue: "glucose", classification: "RESTRICTED", effect: "BLOCK", reason: "x y z" }), BadRequestException);
      await assert.rejects(() => policyAdmin.add(A.id, A.supervisor, { matchKind: "NAME", matchValue: "Valid name", classification: "RESTRICTED", effect: "BLOCK", reason: "" }), hasCode("LAB_POLICY_REASON"));
      // it really blocks, in person and from a video visit
      await closeAll(A);
      const o = await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, tests: [{ nameEn: "Zzz Special Marker panel" }] });
      await assert.rejects(() => orders.issue(A.id, A.doc, o.id), (e) => e instanceof UnprocessableEntityException && hasCode("LAB_TEST_RESTRICTED")(e));
      const v = await visit(A);
      const t = await orders.createTelehealthDraft(A.id, A.doc, v.appt.id, { tests: [{ nameEn: "Zzz Special Marker panel" }] });
      await assert.rejects(() => orders.issue(A.id, A.doc, t.id), hasCode("LAB_TEST_RESTRICTED"));
      // another organisation is unaffected
      const ob = await orders.createDraft(B.id, B.doc, { clinicId: B.clinicId, patientId: B.patientId, tests: [{ nameEn: "Zzz Special Marker panel" }] });
      assert.equal((await orders.issue(B.id, B.doc, ob.id)).version, 1);
    });
    it("loosening needs the organisation owner and a real reason: ALLOW rules and switching off a BLOCK; the platform rows can never be edited here", async () => {
      const platform = await prisma.labTestPolicy.findFirstOrThrow({ where: { tenantId: null, effect: "BLOCK", active: true, matchKind: "NAME" } });
      await assert.rejects(() => policyAdmin.add(A.id, A.supervisor, { matchKind: "NAME", matchValue: platform.matchValue, classification: platform.classification, effect: "ALLOW", reason: "We hold the licence for this" }), hasCode("LAB_POLICY_OWNER_ONLY"));
      await assert.rejects(() => policyAdmin.add(A.id, A.owner, { matchKind: "NAME", matchValue: platform.matchValue, classification: platform.classification, effect: "ALLOW", reason: "short" }), hasCode("LAB_POLICY_ALLOW_REASON"));
      const allow = await policyAdmin.add(A.id, A.owner, { matchKind: "NAME", matchValue: platform.matchValue, classification: platform.classification, effect: "ALLOW", reason: "Licensed counselling service in place" });
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.id, action: "LAB_POLICY_ALLOW_ADDED", resourceId: allow.id } }));
      await closeAll(A);
      const o = await orders.createDraft(A.id, A.doc, { clinicId: A.clinicId, patientId: A.patientId, tests: [{ nameEn: `${platform.matchValue} screen` }] });
      assert.equal((await orders.issue(A.id, A.doc, o.id)).version, 1, "an explicit organisation ALLOW lifts the platform block, as designed");
      const mine = await prisma.labTestPolicy.findFirstOrThrow({ where: { tenantId: A.id, matchValue: "Zzz Special Marker", active: true } });
      await assert.rejects(() => policyAdmin.deactivate(A.id, A.supervisor, mine.id), hasCode("LAB_POLICY_OWNER_ONLY"));
      assert.equal((await policyAdmin.deactivate(A.id, A.owner, mine.id)).active, false);
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.id, action: "LAB_POLICY_RULE_DEACTIVATED", resourceId: mine.id } }));
      assert.equal((await policyAdmin.deactivate(A.id, A.owner, mine.id)).active, false, "idempotent");
      assert.equal((await policyAdmin.deactivate(A.id, A.supervisor, allow.id)).active, false, "switching off an ALLOW makes the list stricter: a supervisor may");
      await assert.rejects(() => policyAdmin.deactivate(A.id, A.owner, platform.id), (e) => e instanceof NotFoundException && hasCode("LAB_POLICY_NOT_FOUND")(e));
      await assert.rejects(() => policyAdmin.deactivate(B.id, B.owner, mine.id), NotFoundException, "another organisation's rule id");
      assert.equal((await prisma.labTestPolicy.findUniqueOrThrow({ where: { id: platform.id } })).active, true);
    });
  });

  // ───────────────────────── 3. external-doctor intake ─────────────────────────
  describe("external-doctor intake API", () => {
    const path = "/api/v1/public/lab-order-intake/orders";
    let ipN = 0;
    const doctorBody = (key: string, code: string, o: Record<string, unknown> = {}) => ({ idempotencyKey: key, patientCode: code, doctor: { name: "Dr Outside Synthetic", licenceNo: "EG-OUT-0001", facility: "Outside Lab Clinic" }, tests: [{ nameEn: "Glucose fasting", loincNum: "2345-7" }, { nameEn: "HbA1c" }], priority: "ROUTINE", clinicalInfo: "Polyuria", orderDate: new Date().toISOString().slice(0, 10), ...o });
    function signed(body: unknown, o: { key?: string; secret?: string; ts?: number; nonce?: string; ip?: string; sig?: string; method?: string; path?: string; rawOverride?: Buffer } = {}) {
      const raw = Buffer.from(JSON.stringify(body));
      const ts = String(o.ts ?? Date.now());
      const nonce = o.nonce ?? randomBytes(16).toString("hex");
      const canon = marketplaceCanonicalString({ timestamp: ts, nonce, method: o.method ?? "POST", path: o.path ?? path, bodySha256: sha256BodyHex(raw) });
      const sig = o.sig ?? signMarketplaceRequest(o.secret ?? secret, canon);
      const req = { headers: { "x-kiorly-key-id": o.key ?? partnerKey, "x-kiorly-timestamp": ts, "x-kiorly-nonce": nonce, "x-kiorly-signature": sig } as Record<string, string>, method: "POST", originalUrl: path, url: path, rawBody: o.rawOverride ?? raw, body, socket: { remoteAddress: o.ip ?? `10.77.${stamp % 200}.${++ipN}` }, labIntakePartner: undefined as unknown };
      const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
      return { req, ctx, nonce };
    }
    const partner = () => ({ keyId: partnerKey, secret, tenantId: A.id });
    const newCode = async (t = A, patientId = t.patientId) => (await ext.createClaimCode(t.id, t.doc, patientId)).code;

    it("claim codes: shown once, only the hash is stored, capped per patient, never for a sample patient or another organisation's patient", async () => {
      const c = await ext.createClaimCode(A.id, A.doc, A.patientId);
      assert.match(c.code, /^LAB-/);
      const rows = await prisma.externalLabClaimCode.findMany({ where: { tenantId: A.id, patientId: A.patientId } });
      assert.ok(rows.length >= 1);
      assert.ok(rows.every((r) => r.codeHash.length === 64 && !JSON.stringify(r).includes(c.code.replace(/-/g, ""))));
      assert.ok(c.expiresAt.getTime() - Date.now() <= 72 * 3_600_000 + 5000);
      assert.ok((await ext.createClaimCode(A.id, A.doc, A.patientId, 5000)).expiresAt.getTime() - Date.now() <= 168 * 3_600_000 + 5000, "ttl is capped");
      await prisma.externalLabClaimCode.deleteMany({ where: { tenantId: A.id } });
      for (let i = 0; i < 5; i++) await ext.createClaimCode(A.id, A.doc, A.patientId);
      await assert.rejects(() => ext.createClaimCode(A.id, A.doc, A.patientId), (e) => e instanceof HttpException && e.getStatus() === 429 && hasCode("CLAIM_CODE_LIMIT")(e));
      await prisma.externalLabClaimCode.deleteMany({ where: { tenantId: A.id } });
      await assert.rejects(() => ext.createClaimCode(A.id, A.doc, B.patientId), NotFoundException);
      const sample = await prisma.patient.create({ data: { tenantId: A.id, mrn: `FU-S-${stamp}`, firstNameEn: "Sample", lastNameEn: "Patient", gender: Gender.M, phone: `2014${String(stamp).slice(-8)}`, homeBranchId: A.clinicId, isSample: true } });
      await assert.rejects(() => ext.createClaimCode(A.id, A.doc, sample.id), hasCode("EXTERNAL_SAMPLE_PATIENT"));
    });

    it("a correctly signed request passes the guard and is stored UNVERIFIED with nothing else: no snapshot, no token, no outbox event, no order, and the code is used up", async () => {
      const code = await newCode();
      const body = doctorBody(`k-${stamp}-1`, code);
      const g = signed(body);
      assert.equal(await guard.canActivate(g.ctx), true);
      assert.deepEqual(g.req.labIntakePartner, partner());
      const before = { snaps: await prisma.labOrderSnapshot.count({ where: { tenantId: A.id } }), tokens: await prisma.labOrderVerificationToken.count({ where: { tenantId: A.id } }), out: await prisma.outboxEvent.count({ where: { tenantId: A.id } }), orders: await prisma.clinicalOrder.count({ where: { tenantId: A.id } }) };
      const r = await ext.intakeFromDoctor(partner(), body);
      assert.equal(r.replayed, false);
      assert.equal(r.verification, "UNVERIFIED");
      assert.equal(r.status, "RECEIVED");
      const row = await prisma.externalLabOrder.findUniqueOrThrow({ where: { id: r.id } });
      assert.deepEqual([row.verification, row.source, row.partnerKeyId, row.patientId, row.doctorLicenceNo], ["UNVERIFIED", "EXTERNAL_DOCTOR", partnerKey, A.patientId, "EG-OUT-0001"]);
      assert.deepEqual(row.tests, [{ nameEn: "Glucose fasting", loincNum: "2345-7" }, { nameEn: "HbA1c" }]);
      assert.deepEqual({ snaps: await prisma.labOrderSnapshot.count({ where: { tenantId: A.id } }), tokens: await prisma.labOrderVerificationToken.count({ where: { tenantId: A.id } }), out: await prisma.outboxEvent.count({ where: { tenantId: A.id } }), orders: await prisma.clinicalOrder.count({ where: { tenantId: A.id } }) }, before);
      const claim = await prisma.externalLabClaimCode.findFirstOrThrow({ where: { consumedOrderId: row.id } });
      assert.ok(claim.consumedAt);
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.id, action: "LAB_EXTERNAL_ORDER_RECEIVED", resourceId: row.id } }));
      assert.ok(!JSON.stringify(r).includes(A.patientId), "the answer carries no patient data");
      // the database itself refuses to call it anything but UNVERIFIED
      await assert.rejects(() => prisma.$executeRawUnsafe(`UPDATE "ExternalLabOrder" SET "verification"='VERIFIED' WHERE id=$1`, row.id), /always_unverified|check constraint/i);
    });

    it("replay: the same key and content returns the same record (even though the code is used up); the same key with other content is a conflict; a used code with a new key is refused", async () => {
      const code = await newCode();
      const body = doctorBody(`k-${stamp}-2`, code);
      const a = await ext.intakeFromDoctor(partner(), body);
      const again = await ext.intakeFromDoctor(partner(), body);
      assert.deepEqual([again.replayed, again.id], [true, a.id]);
      await assert.rejects(() => ext.intakeFromDoctor(partner(), { ...body, tests: [{ nameEn: "Different test" }] }), (e) => e instanceof ConflictException && hasCode("INTAKE_IDEMPOTENCY_CONFLICT")(e));
      await assert.rejects(() => ext.intakeFromDoctor(partner(), { ...body, idempotencyKey: `k-${stamp}-2b` }), (e) => e instanceof NotFoundException && hasCode("INTAKE_PATIENT_CODE_INVALID")(e));
      assert.equal(await prisma.externalLabOrder.count({ where: { tenantId: A.id, idempotencyKey: `k-${stamp}-2` } }), 1);
    });

    it("fail-closed identity: unknown, malformed, expired, used and another organisation's codes are all the same refusal; validation errors do not use up the code", async () => {
      const msgs = new Set<string>();
      const attempt = async (body: unknown, p = partner()) => { try { await ext.intakeFromDoctor(p, body); return "NO ERROR"; } catch (e) { msgs.add(code2(e)); return (e as { status?: number }).status; } };
      const code2 = (e: unknown) => JSON.stringify((e as { getResponse: () => unknown }).getResponse());
      assert.equal(await attempt(doctorBody(`k-${stamp}-3a`, "LAB-AAAA-BBBB-CCCC")), 404);
      assert.equal(await attempt(doctorBody(`k-${stamp}-3b`, "garbage")), 404);
      assert.equal(await attempt(doctorBody(`k-${stamp}-3c`, undefined as never)), 404);
      const expired = await newCode();
      await prisma.externalLabClaimCode.updateMany({ where: { tenantId: A.id, consumedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
      assert.equal(await attempt(doctorBody(`k-${stamp}-3d`, expired)), 404);
      const bCode = await newCode(B);
      assert.equal(await attempt(doctorBody(`k-${stamp}-3e`, bCode)), 404, "a code of another organisation");
      assert.equal(await prisma.externalLabClaimCode.count({ where: { tenantId: B.id, consumedAt: { not: null } } }), 0, "and it was not used up");
      assert.equal(msgs.size, 1, `every refusal is the same: ${[...msgs].join(" | ")}`);
      const valid = await newCode();
      await assert.rejects(() => ext.intakeFromDoctor(partner(), doctorBody(`k-${stamp}-3f`, valid, { doctor: { name: "Dr X" } })), BadRequestException);
      assert.equal((await prisma.externalLabClaimCode.findFirstOrThrow({ where: { tenantId: A.id, codeHash: { not: "" }, consumedAt: null, expiresAt: { gt: new Date() } } })).consumedAt, null, "a rejected body leaves the code usable");
      assert.equal((await ext.intakeFromDoctor(partner(), doctorBody(`k-${stamp}-3g`, valid))).replayed, false);
      // a deleted patient's code is the same refusal
      const gone = await prisma.patient.create({ data: { tenantId: A.id, mrn: `FU-D-${stamp}`, firstNameEn: "Gone", lastNameEn: "Patient", gender: Gender.M, phone: `2015${String(stamp).slice(-8)}`, homeBranchId: A.clinicId } });
      const goneCode = await newCode(A, gone.id);
      await prisma.patient.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
      assert.equal(await attempt(doctorBody(`k-${stamp}-3h`, goneCode)), 404);
    });

    it("concurrency: ten parallel requests with the same one-time code create exactly one order", async () => {
      const code = await newCode();
      const res = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => ext.intakeFromDoctor(partner(), doctorBody(`k-${stamp}-par-${i}`, code))));
      assert.equal(res.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(res.filter((r) => r.status === "rejected" && (r.reason as { status?: number }).status === 404).length, 9);
      assert.equal(await prisma.externalLabOrder.count({ where: { tenantId: A.id, idempotencyKey: { startsWith: `k-${stamp}-par-` } } }), 1);
    });

    it("the guard: wrong secret, tampered body, wrong path or method, stale or future timestamp, unknown key, missing headers and a replayed nonce are the SAME 401; nothing is stored for them", async () => {
      const body = doctorBody(`k-${stamp}-g`, "LAB-AAAA-BBBB-CCCC");
      const msgs = new Set<string>();
      const refused = async (s: ReturnType<typeof signed>) => { try { await guard.canActivate(s.ctx); return "PASSED"; } catch (e) { msgs.add(JSON.stringify((e as { getResponse: () => unknown }).getResponse())); return e instanceof UnauthorizedException ? 401 : (e as { status?: number }).status; } };
      assert.equal(await refused(signed(body, { secret: "wrong-secret-wrong-secret-wrong" })), 401);
      assert.equal(await refused(signed(body, { rawOverride: Buffer.from(JSON.stringify({ ...body, tests: [{ nameEn: "Other" }] })) })), 401);
      assert.equal(await refused(signed(body, { path: "/api/v1/public/lab-order-intake/other" })), 401);
      assert.equal(await refused(signed(body, { method: "PUT" })), 401);
      assert.equal(await refused(signed(body, { ts: Date.now() - 10 * 60_000 })), 401);
      assert.equal(await refused(signed(body, { ts: Date.now() + 10 * 60_000 })), 401);
      assert.equal(await refused(signed(body, { key: "kt_unknown_key" })), 401);
      const noSig = signed(body); delete noSig.req.headers["x-kiorly-signature"];
      assert.equal(await refused(noSig), 401);
      const shortNonce = signed(body, { nonce: "abc" });
      assert.equal(await refused(shortNonce), 401);
      const ok = signed(body, { nonce: `n${randomBytes(12).toString("hex")}` });
      assert.equal(await guard.canActivate(ok.ctx), true);
      assert.equal(await refused(signed(body, { nonce: ok.nonce })), 401, "a replay of a used nonce");
      assert.equal(msgs.size, 1, `one uniform refusal, got ${[...msgs].join(" | ")}`);
      assert.match([...msgs][0]!, /INTAKE_AUTH_FAILED/);
    });

    it("the guard fails closed when no partner is configured or the configuration is malformed", async () => {
      const keep = process.env.LAB_INTAKE_PARTNERS;
      try {
        for (const v of [undefined, "", "garbage", `${partnerKey}:short:${A.id}`, `${partnerKey}:${secret}`]) {
          if (v === undefined) delete process.env.LAB_INTAKE_PARTNERS; else process.env.LAB_INTAKE_PARTNERS = v;
          await assert.rejects(() => guard.canActivate(signed(doctorBody("k-cfg-0001", "x")).ctx), UnauthorizedException, String(v));
        }
      } finally {
        process.env.LAB_INTAKE_PARTNERS = keep;
      }
    });

    it("rate limits: an address with too many failed attempts is refused with 429 even for a valid request; a partner key is limited per minute", async () => {
      const badIp = `10.88.${stamp % 200}.1`;
      for (let i = 0; i < LAB_INTAKE_LIMITS.miss.limit; i++) await assert.rejects(() => guard.canActivate(signed({ x: i }, { secret: "wrong-secret-wrong-secret-wrong", ip: badIp }).ctx), UnauthorizedException);
      await assert.rejects(() => guard.canActivate(signed({ x: 1 }, { ip: badIp }).ctx), (e) => e instanceof HttpException && e.getStatus() === 429 && hasCode("INTAKE_RATE_LIMITED")(e));
      await assert.doesNotReject(() => guard.canActivate(signed({ x: 1 }, { ip: `10.88.${stamp % 200}.2` }).ctx), "another address is unaffected");
      await prisma.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'labint:key:%'`);
      let ok = 0;
      let limited = 0;
      for (let i = 0; i < LAB_INTAKE_LIMITS.key.limit + 5; i++) {
        try { await guard.canActivate(signed({ i }, { ip: `10.89.${stamp % 200}.${i}` }).ctx); ok++; } catch (e) { if ((e as { status?: number }).status === 429) limited++; else throw e; }
      }
      assert.equal(ok, LAB_INTAKE_LIMITS.key.limit);
      assert.equal(limited, 5);
    });
  });

  // ───────────────────────── 2. patient upload + review + adopt ─────────────────────────
  describe("patient external-order upload, review and adoption", () => {
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n% synthetic outside order\n"), randomBytes(200)]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200)]);
    const up = (patientId: string, key: string, file: Buffer = pdf, o: Record<string, unknown> = {}) => ext.uploadFromPatient(patientId, { idempotencyKey: key, contentBase64: file.toString("base64"), doctorName: "Dr Elsewhere", facilityName: "Elsewhere Clinic", note: "My doctor gave me this", ...o });
    let uploadId = "";

    it("the patient's upload is stored UNVERIFIED with its file, hashed; no snapshot, token, outbox event or order is created and nothing can reach a lab from it", async () => {
      const before = { snaps: await prisma.labOrderSnapshot.count({ where: { tenantId: A.id } }), tokens: await prisma.labOrderVerificationToken.count({ where: { tenantId: A.id } }), out: await prisma.outboxEvent.count({ where: { tenantId: A.id } }), orders: await prisma.clinicalOrder.count({ where: { tenantId: A.id } }) };
      const r = await up(A.patientId, `u-${stamp}-1`);
      uploadId = r.id;
      assert.deepEqual([r.replayed, r.verification, r.status], [false, "UNVERIFIED", "RECEIVED"]);
      const row = await prisma.externalLabOrder.findUniqueOrThrow({ where: { id: r.id } });
      assert.deepEqual([row.source, row.verification, row.documentMime, row.documentBytes, row.tenantId], ["PATIENT_UPLOAD", "UNVERIFIED", "application/pdf", pdf.length, A.id]);
      assert.equal(row.documentSha256, (await import("node:crypto")).createHash("sha256").update(pdf).digest("hex"));
      assert.ok(mem.has(row.documentKey!) && mem.get(row.documentKey!)!.equals(pdf), "stored byte for byte");
      assert.ok(row.documentKey!.startsWith(`${A.id}/lab-external/`), "tenant-scoped key");
      assert.deepEqual({ snaps: await prisma.labOrderSnapshot.count({ where: { tenantId: A.id } }), tokens: await prisma.labOrderVerificationToken.count({ where: { tenantId: A.id } }), out: await prisma.outboxEvent.count({ where: { tenantId: A.id } }), orders: await prisma.clinicalOrder.count({ where: { tenantId: A.id } }) }, before);
    });
    it("the bytes decide: a renamed executable, an oversize file, bad base64 and a missing file are refused and store nothing; a PNG is accepted", async () => {
      const count = () => prisma.externalLabOrder.count({ where: { tenantId: A.id } });
      const n = await count();
      const files = mem.size;
      await assert.rejects(() => up(A.patientId, `u-${stamp}-x1`, Buffer.from("MZ\x90\x00 definitely an executable file"), { mimeType: "application/pdf", fileName: "order.pdf" }), hasCode("UPLOAD_TYPE"));
      await assert.rejects(() => up(A.patientId, `u-${stamp}-x2`, Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(5 * 1024 * 1024 + 10, 1)])), hasCode("UPLOAD_TOO_LARGE"));
      await assert.rejects(() => ext.uploadFromPatient(A.patientId, { idempotencyKey: `u-${stamp}-x3`, contentBase64: "***not base64***" }), hasCode("UPLOAD_ENCODING"));
      await assert.rejects(() => ext.uploadFromPatient(A.patientId, { idempotencyKey: `u-${stamp}-x4` }), hasCode("UPLOAD_FILE_REQUIRED"));
      await assert.rejects(() => ext.uploadFromPatient(A.patientId, { idempotencyKey: "short", contentBase64: pdf.toString("base64") }), hasCode("UPLOAD_IDEMPOTENCY_KEY"));
      await assert.rejects(() => up(A.patientId, `u-${stamp}-x5`, pdf, { orderDate: "2999-01-01" }), hasCode("UPLOAD_DATE"));
      await assert.rejects(() => up(A.patientId, `u-${stamp}-x6`, pdf, { tests: [{ nameEn: "x" }] }), BadRequestException);
      assert.equal(await count(), n);
      assert.equal(mem.size, files, "no file was stored for a refused upload");
      assert.equal((await up(A.patientId, `u-${stamp}-png`, png)).status, "RECEIVED");
    });
    it("replay returns the same record; the same key with another file is a conflict; an unknown, deleted or sample patient is a uniform 404", async () => {
      const a = await up(A.patientId, `u-${stamp}-r`);
      const b = await up(A.patientId, `u-${stamp}-r`);
      assert.deepEqual([b.replayed, b.id], [true, a.id]);
      await assert.rejects(() => up(A.patientId, `u-${stamp}-r`, png), hasCode("UPLOAD_IDEMPOTENCY_CONFLICT"));
      await assert.rejects(() => up("no-such-patient", `u-${stamp}-n1`), hasCode("UPLOAD_PATIENT_NOT_FOUND"));
      const gone = await prisma.patient.create({ data: { tenantId: A.id, mrn: `FU-U-${stamp}`, firstNameEn: "Gone", lastNameEn: "Uploader", gender: Gender.M, phone: `2016${String(stamp).slice(-8)}`, homeBranchId: A.clinicId, deletedAt: new Date() } });
      await assert.rejects(() => up(gone.id, `u-${stamp}-n2`), hasCode("UPLOAD_PATIENT_NOT_FOUND"));
      const sample = await prisma.patient.findFirstOrThrow({ where: { tenantId: A.id, isSample: true } });
      await assert.rejects(() => up(sample.id, `u-${stamp}-n3`), hasCode("UPLOAD_PATIENT_NOT_FOUND"));
    });
    it("rate limit: a patient cannot upload more than 10 a day; and the other patient is unaffected", async () => {
      await prisma.$executeRawUnsafe(`DELETE FROM "RateLimitBucket" WHERE "key" LIKE 'labext:%'`);
      const results = [] as string[];
      for (let i = 0; i < 12; i++) {
        try { await up(B.patientId, `u-${stamp}-rl-${i}`); results.push("ok"); } catch (e) { results.push(String((e as { status?: number; getStatus?: () => number }).getStatus?.() ?? e)); }
      }
      assert.equal(results.filter((x) => x === "ok").length, 10);
      assert.deepEqual(results.slice(10), ["429", "429"]);
      assert.equal((await up(A.patientId, `u-${stamp}-rl-A`)).status, "RECEIVED");
    });
    it("staff review: only this organisation's outside orders are listed, always marked UNVERIFIED; the document is served byte for byte and the viewing is audited", async () => {
      const list = await ext.list(A.id, { status: "RECEIVED" });
      assert.ok(list.length >= 3);
      assert.ok(list.every((r) => r.verification === "UNVERIFIED" && /nobody here has verified/i.test(r.unverifiedNote)));
      assert.ok(list.every((r) => r.status === "RECEIVED"));
      assert.equal((await ext.list(B.id)).some((r) => r.id === uploadId), false);
      assert.equal((await ext.get(A.id, uploadId)).document?.mime, "application/pdf");
      await assert.rejects(() => ext.get(B.id, uploadId), NotFoundException);
      const d = await ext.document(A.id, A.doc, uploadId);
      const chunks: Buffer[] = [];
      for await (const c of d.stream) chunks.push(Buffer.from(c));
      assert.ok(Buffer.concat(chunks).equals(pdf));
      assert.equal(d.mime, "application/pdf");
      assert.match(d.filename, /\.pdf$/);
      assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.id, action: "LAB_EXTERNAL_DOCUMENT_VIEWED", resourceId: uploadId } }));
      await assert.rejects(() => ext.document(B.id, B.doc, uploadId), NotFoundException);
    });
    it("reject needs a reason, is recorded and happens once", async () => {
      const r = await up(A.patientId, `u-${stamp}-rej`);
      await assert.rejects(() => ext.reject(A.id, A.doc, r.id, " "), hasCode("EXTERNAL_REJECT_REASON_REQUIRED"));
      await assert.rejects(() => ext.reject(B.id, B.doc, r.id, "not yours"), NotFoundException);
      const out = await ext.reject(A.id, A.doc, r.id, "Illegible document");
      assert.deepEqual([out.status, out.rejectReason, out.verification], ["REJECTED", "Illegible document", "UNVERIFIED"]);
      await assert.rejects(() => ext.reject(A.id, A.doc, r.id, "again"), hasCode("EXTERNAL_ORDER_NOT_OPEN"));
      await assert.rejects(() => ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId, tests: [{ nameEn: "Glucose" }] }), hasCode("EXTERNAL_ORDER_NOT_OPEN"));
    });
    it("adoption is the ONLY way onward: a picture with no tests needs the doctor to type them; the draft goes through the normal gate and the snapshot says it came from an UNVERIFIED outside order", async () => {
      await closeAll(A);
      const r = await up(A.patientId, `u-${stamp}-adopt`);
      await assert.rejects(() => ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId }), (e) => e instanceof UnprocessableEntityException && hasCode("EXTERNAL_ORDER_NO_TESTS")(e));
      assert.equal((await prisma.externalLabOrder.findUniqueOrThrow({ where: { id: r.id } })).status, "RECEIVED", "a refused adoption leaves it open");
      await assert.rejects(() => ext.adopt(A.id, A.doc, r.id, { clinicId: B.clinicId, tests: [{ nameEn: "Glucose" }] }), NotFoundException);
      assert.equal((await prisma.externalLabOrder.findUniqueOrThrow({ where: { id: r.id } })).status, "RECEIVED", "a failed adoption is rolled back");
      await assert.rejects(() => ext.adopt(B.id, B.doc, r.id, { clinicId: B.clinicId, tests: [{ nameEn: "Glucose" }] }), NotFoundException);
      const outBefore = await prisma.outboxEvent.count({ where: { tenantId: A.id } });
      const a = await ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId, tests: [{ nameEn: "Glucose fasting", loincNum: "2345-7" }, { nameEn: "HbA1c" }], clinicalInfo: "Per outside doctor" });
      const draft = await prisma.clinicalOrder.findUniqueOrThrow({ where: { id: a.draftOrderId }, include: { items: true } });
      assert.deepEqual([draft.status, draft.labDocStatus, draft.adoptedFromExternalId, draft.patientId, draft.items.length], ["DRAFT", null, r.id, A.patientId, 2]);
      const ex = await prisma.externalLabOrder.findUniqueOrThrow({ where: { id: r.id } });
      assert.deepEqual([ex.status, ex.adoptedOrderId, ex.verification], ["ADOPTED", draft.id, "UNVERIFIED"]);
      assert.equal(await prisma.outboxEvent.count({ where: { tenantId: A.id } }), outBefore, "adopting sends nothing anywhere");
      await assert.rejects(() => ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId, tests: [{ nameEn: "Glucose" }] }), hasCode("EXTERNAL_ORDER_NOT_OPEN"));
      // an unverified doctor cannot issue it: the gate applies exactly as for any order
      await assert.rejects(() => orders.issue(A.id, A.unverified, draft.id), hasCode("PRACTITIONER_NOT_VERIFIED"));
      assert.equal(await prisma.labOrderSnapshot.count({ where: { orderId: draft.id } }), 0);
      const issued = await orders.issue(A.id, A.doc, draft.id);
      assert.equal(issued.version, 1);
      const s1 = await snapOf(draft.id, 1);
      assert.deepEqual(s1.content.derivedFrom, { externalOrderId: r.id, source: "PATIENT_UPLOAD", contentSha256: ex.contentSha256, claimedDoctorName: "Dr Elsewhere", verification: "UNVERIFIED" });
      assert.equal(s1.content.prescriber.userId, A.docId, "the prescriber is the Clinic doctor who issued it, never the outside doctor");
      assert.notEqual(s1.content.prescriber.displayName, "Dr Elsewhere");
      const ev = (await events(A, "LabOrderIssued")).filter((e) => (e.payload as { labOrderId: string }).labOrderId === draft.id);
      assert.equal(ev.length, 1);
      assert.equal((ev[0]!.payload as { issuerKind: string }).issuerKind, "KIORLY_CLINIC");
      assert.ok(!JSON.stringify(ev[0]!.payload).includes("Dr Elsewhere"), "the outside doctor's claimed name never travels as the prescriber");
      const am = await orders.amend(A.id, A.doc, draft.id, { tests: [{ nameEn: "Glucose fasting", loincNum: "2345-7" }] });
      assert.equal(am.version, 2);
      assert.equal((await snapOf(draft.id, 2)).content.derivedFrom?.verification, "UNVERIFIED", "every later version keeps saying so");
      const pdfOut = await orders.pdf(A.id, A.doc, draft.id);
      assert.ok(pdfOut.pdf.length > 2000);
    });
    it("concurrency: five parallel adoptions of the same outside order make exactly one draft", async () => {
      const r = await up(A.patientId, `u-${stamp}-adoptpar`);
      const res = await Promise.allSettled(Array.from({ length: 5 }, () => ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId, tests: [{ nameEn: "Ferritin" }] })));
      assert.equal(res.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal(await prisma.clinicalOrder.count({ where: { tenantId: A.id, adoptedFromExternalId: r.id } }), 1);
    });
    it("a doctor intake can be adopted the same way, with its claimed licence kept as a claim", async () => {
      const c = await ext.createClaimCode(A.id, A.doc, A.patientId);
      const r = await ext.intakeFromDoctor({ keyId: partnerKey, secret, tenantId: A.id }, { idempotencyKey: `k-${stamp}-adopt`, patientCode: c.code, doctor: { name: "Dr Outside Synthetic", licenceNo: "EG-OUT-0001" }, tests: [{ nameEn: "Lipid profile" }] });
      const view = await ext.get(A.id, r.id);
      assert.deepEqual([view.verification, view.claimedDoctor.licenceNo, view.source], ["UNVERIFIED", "EG-OUT-0001", "EXTERNAL_DOCTOR"]);
      const a = await ext.adopt(A.id, A.doc, r.id, { clinicId: A.clinicId });
      assert.equal((await prisma.clinicalOrder.findUniqueOrThrow({ where: { id: a.draftOrderId }, include: { items: true } })).items[0]!.nameEn, "Lipid profile");
    });
  });
});
