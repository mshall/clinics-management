import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { DrugCatalogService } from "./drug-catalog.service";
import { RxSafetyCheckService } from "./rx-safety-check.service";
import { ConsentPolicyService } from "../compliance/consent-policy.service";
import { EncountersService } from "../encounters/encounters.service";
import { RecordShareService } from "../marketplace/record-share.service";
import { MessagingService } from "../messaging/messaging.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import type { UsageMeterService } from "../usage/usage-meter.service";
import { ErxNoticeService } from "./erx-notices.service";
import { RxShareService } from "./rx-share.service";
import { buildWorld, cleanup } from "../home-visits/hv-test-kit";

const stamp = Date.now();
const prisma = createPrismaClient();
const prismaSvc = prisma as unknown as PrismaService;
const audit = new AuditService(prismaSvc);
const notices = new ErxNoticeService(prismaSvc);
function rx(): RxShareService {
  const consent = new MessagingConsentService(prismaSvc, audit, new ConsentPolicyService(prismaSvc, audit));
  const usage = { assertWhatsAppQuota: async () => undefined } as unknown as UsageMeterService;
  return new RxShareService(prismaSvc, new MessagingService(prismaSvc, consent, usage), audit, new RecordShareService(prismaSvc), new OutboxEventService(prismaSvc));
}
function encounters(): EncountersService {
  return new EncountersService(
    prismaSvc, {} as never, {} as never, {} as never, new DrugCatalogService(prismaSvc), new RxSafetyCheckService(prismaSvc), audit,
    { put: async () => undefined, deleteObject: async () => undefined } as never, {} as never,
    { shareAfterSignOff: async () => null } as never, { emitStatusChange: async () => undefined } as never, { enqueueProcessDocument: async () => undefined } as never,
  );
}

describe("eRx doctor notices (cancel, supersede, pharmacy chosen)", () => {
  let tenantId: string, clinicId: string, docId: string, supId: string, patientId: string, doc: JwtUser, sup: JwtUser, otherTenantClinic: string | null = null;
  let originalGate: string; const encIds: string[] = []; let saved: string | undefined;

  const visit = async () => { const e = await prisma.encounter.create({ data: { tenantId, clinicId, patientId, clinicianId: docId, visitType: "Office visit", medications: { create: { tenantId, drugName: "Panadol 500mg", dosage: "1 tab", frequency: "TID", duration: "5 days" } } } }); encIds.push(e.id); return e.id; };

  before(async () => {
    saved = process.env.ERX_DOCTOR_NOTICES;
    await prisma.$connect();
    // own organisation (never the shared seeded one): the eRx prescriber gate is a per-organisation setting other test files change in parallel
    const own = await buildWorld(prisma, `erxn${stamp}`);
    tenantId = own.tenantId; clinicId = own.clinicId;
    originalGate = (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).erxRequireVerifiedPrescriber;
    await prisma.tenant.update({ where: { id: tenantId }, data: { erxRequireVerifiedPrescriber: "OFF" } });
    const u = await prisma.user.create({ data: { tenantId, email: `erxn-${stamp}@example.test`, passwordHash: "x", displayName: "Dr Notice", role: UserRole.PHYSICIAN, profession: "PHYSICIAN" } });
    const s = await prisma.user.create({ data: { tenantId, email: `erxns-${stamp}@example.test`, passwordHash: "x", displayName: "Supervisor Notice", role: UserRole.GROUP_ADMIN } });
    docId = u.id; supId = s.id;
    doc = { userId: u.id, tenantId, role: u.role, email: u.email } as JwtUser;
    sup = { userId: s.id, tenantId, role: s.role, email: s.email } as JwtUser;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `ERXN-${stamp}`, firstNameEn: "Salma", lastNameEn: "Notice", gender: "UNKNOWN", phone: "+201055500096" } })).id;
    otherTenantClinic = (await prisma.clinic.findFirst({ where: { tenantId: { not: tenantId } } }))?.id ?? null;
  });
  beforeEach(() => { delete process.env.ERX_DOCTOR_NOTICES; });
  after(async () => {
    if (saved === undefined) delete process.env.ERX_DOCTOR_NOTICES; else process.env.ERX_DOCTOR_NOTICES = saved;
    await prisma.erxNotice.deleteMany({ where: { tenantId, recipientUserId: { in: [docId, supId] } } }).catch(() => undefined);
    await prisma.tenant.update({ where: { id: tenantId }, data: { erxRequireVerifiedPrescriber: originalGate as never } }).catch(() => undefined);
    await prisma.outboxEvent.deleteMany({ where: { tenantId, aggregateType: "Prescription", aggregateId: { in: encIds } } }).catch(() => undefined);
    await prisma.encounter.deleteMany({ where: { id: { in: encIds } } }).catch(() => undefined);
    await prisma.patient.delete({ where: { id: patientId } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [docId, supId] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [docId, supId] } } }).catch(() => undefined);
    await prisma.$disconnect();
    await cleanup(prisma, tenantId).catch(() => undefined);
  });

  it("off by default: a supervisor cancelling writes no notice and the inbound event is acknowledged and ignored", async () => {
    const id = await visit();
    await encounters().finalize(tenantId, doc, id);
    await rx().cancel(tenantId, id, sup, "Issued in error", "ISSUED_IN_ERROR");
    assert.equal(await prisma.erxNotice.count({ where: { encounterId: id } }), 0);
    assert.deepEqual(await notices.handleInbound({ type: "PrescriptionPharmacyChosen", eventId: "e1", data: { prescriptionId: id, clinicId } }), { outcome: "DISABLED" });
  });

  it("on: a supervisor cancel notifies the prescriber, the prescriber's own cancel does not, a repeat is one notice", async () => {
    process.env.ERX_DOCTOR_NOTICES = "on";
    const a = await visit();
    await encounters().finalize(tenantId, doc, a);
    await rx().cancel(tenantId, a, sup, "Issued in error", "ISSUED_IN_ERROR");
    await rx().cancel(tenantId, a, sup, "Issued in error", "ISSUED_IN_ERROR");
    const list = await notices.list(tenantId, docId);
    const mine = list.filter((n) => n.encounterId === a);
    assert.deepEqual(mine.map((n) => [n.kind, n.version]), [["RX_CANCELLED", 1]]);
    assert.ok(!JSON.stringify(mine).includes("Salma") && !JSON.stringify(mine).includes("Panadol"), "no patient data or drug text");
    const b = await visit();
    await encounters().finalize(tenantId, doc, b);
    await rx().cancel(tenantId, b, doc, "Changed my mind", "OTHER");
    assert.equal(await prisma.erxNotice.count({ where: { encounterId: b } }), 0);
  });

  it("on: a supervisor amending (superseding) notifies the prescriber; the notice is private to the recipient and can be read once", async () => {
    process.env.ERX_DOCTOR_NOTICES = "on";
    const id = await visit();
    await encounters().finalize(tenantId, doc, id);
    await encounters().amend(tenantId, sup, id, "Dose correction by supervisor");
    const n = (await notices.list(tenantId, docId)).find((x) => x.encounterId === id)!;
    assert.deepEqual([n.kind, n.version, n.readAt], ["RX_SUPERSEDED", 1, null]);
    assert.equal((await notices.list(tenantId, supId)).filter((x) => x.encounterId === id).length, 0);
    assert.deepEqual(await notices.markRead(tenantId, supId, n.id), { updated: 0 });
    assert.deepEqual(await notices.markRead(tenantId, docId, n.id), { updated: 1 });
    assert.deepEqual(await notices.markRead(tenantId, docId, n.id), { updated: 0 });
    assert.equal((await notices.list(tenantId, docId, { unreadOnly: true })).filter((x) => x.id === n.id).length, 0);
  });

  it("inbound PrescriptionPharmacyChosen: chosen, changed, duplicate, unknown prescription, wrong clinic, other event types", async () => {
    process.env.ERX_DOCTOR_NOTICES = "on";
    const id = await visit();
    await encounters().finalize(tenantId, doc, id);
    const ev = (eventId: string, data: Record<string, unknown>, type = "PrescriptionPharmacyChosen") => ({ type, eventId, data: { prescriptionId: id, clinicId, pharmacyName: "Al Nour Pharmacy", chosenAt: new Date().toISOString(), ...data } });
    assert.deepEqual(await notices.handleInbound(ev("kx1", { choiceKind: "CHOSEN" })), { outcome: "APPLIED" });
    assert.deepEqual(await notices.handleInbound(ev("kx1", { choiceKind: "CHOSEN" })), { outcome: "DUPLICATE" });
    assert.deepEqual(await notices.handleInbound(ev("kx2", { choiceKind: "CHANGED", pharmacyName: "Al Shifa Pharmacy" })), { outcome: "APPLIED" });
    assert.deepEqual(await notices.handleInbound(ev("kx3", { prescriptionId: "does-not-exist" })), { outcome: "IGNORED" });
    assert.deepEqual(await notices.handleInbound(ev("kx4", { clinicId: otherTenantClinic ?? "other-clinic" })), { outcome: "IGNORED" });
    assert.deepEqual(await notices.handleInbound(ev("kx5", {}, "SomethingElse")), { outcome: "IGNORED" });
    const mine = (await notices.list(tenantId, docId)).filter((n) => n.encounterId === id);
    assert.deepEqual(mine.map((n) => [n.kind, n.pharmacyName]).sort(), [["RX_PHARMACY_CHANGED", "Al Shifa Pharmacy"], ["RX_PHARMACY_CHOSEN", "Al Nour Pharmacy"]]);
  });

  it("retention floor: a visit that issued a prescription cannot be hard deleted (even amended), a draft without one can", async () => {
    const id = await visit();
    await encounters().finalize(tenantId, doc, id);
    await encounters().amend(tenantId, sup, id, "Correction");
    await assert.rejects(() => encounters().delete(tenantId, id, sup), (e: unknown) => JSON.stringify((e as { getResponse(): unknown }).getResponse()).includes("RX_RETENTION_HOLD"));
    assert.ok(await prisma.encounter.findUnique({ where: { id } }));
    assert.ok(await prisma.prescriptionSnapshot.findFirst({ where: { encounterId: id } }));
    const draft = await visit();
    assert.deepEqual(await encounters().delete(tenantId, draft, sup), { ok: true, id: draft });
  });
});
