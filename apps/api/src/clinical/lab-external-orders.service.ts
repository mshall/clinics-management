import { randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import { ExternalLabOrderSource, ExternalLabOrderStatus, Prisma } from "@prisma/client";
import type { Readable } from "node:stream";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { PgRateLimiter } from "../common/pg-rate-limit";
import { PrismaService } from "../prisma/prisma.service";
import { UPLOAD_BLOB_STORAGE, type UploadBlobStorage } from "../storage/upload-blob.storage";
import {
  CLAIM_CODE_DEFAULT_TTL_HOURS,
  CLAIM_CODE_MAX_ACTIVE_PER_PATIENT,
  CLAIM_CODE_MAX_TTL_HOURS,
  EXTERNAL_UNVERIFIED_NOTE,
  clean,
  decodeUpload,
  externalContentDigest,
  hashClaimCode,
  newClaimCode,
  normaliseClaimCode,
  parseDoctorIntake,
  parseExternalTests,
  type ExternalTest,
  type IntakePartner,
} from "./lab-external-intake";
import { LabOrdersService } from "./lab-orders.service";

export const EXTERNAL_UPLOADS_PER_DAY = 10;
export const EXTERNAL_OPEN_PER_PATIENT = 20;
const invalidCode = () => new NotFoundException({ message: "That code is not valid", errorCode: "INTAKE_PATIENT_CODE_INVALID" });

type Row = Awaited<ReturnType<PrismaService["externalLabOrder"]["findFirstOrThrow"]>>;

/** What every caller sees of an outside order. It always says UNVERIFIED; the claimed doctor details are labelled as claims. */
export function presentExternal(r: Row) {
  return {
    id: r.id, source: r.source, status: r.status, verification: "UNVERIFIED" as const, unverifiedNote: EXTERNAL_UNVERIFIED_NOTE,
    patientId: r.patientId, receivedAt: r.receivedAt,
    claimedDoctor: { name: r.doctorName, licenceNo: r.doctorLicenceNo, facility: r.facilityName },
    tests: r.tests as ExternalTest[], priority: r.priority, clinicalInfo: r.clinicalInfo, orderDate: r.orderDate ? r.orderDate.toISOString().slice(0, 10) : null, patientNote: r.patientNote,
    document: r.documentKey ? { mime: r.documentMime, bytes: r.documentBytes, sha256: r.documentSha256 } : null,
    adoptedOrderId: r.adoptedOrderId, rejectReason: r.rejectReason, reviewedAt: r.reviewedAt,
  };
}

/**
 * Orders from outside the Clinic. Two doors, one shape: a signed external doctor (intake API) and the patient's own upload (relayed by the signed marketplace client).
 * Both store an UNVERIFIED record and nothing else: no snapshot, no verification token, no outbox event, no lab. The only way such an order reaches a lab is that a verified Clinic doctor
 * adopts it, which makes a normal DRAFT lab order that passes every normal check (prescriber gate, consent, policy, duplicates) when it is issued.
 */
@Injectable()
export class LabExternalOrdersService {
  private readonly limiter: PgRateLimiter;
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orders: LabOrdersService,
    @Optional() @Inject(UPLOAD_BLOB_STORAGE) private readonly blobs?: UploadBlobStorage,
  ) {
    this.limiter = new PgRateLimiter(prisma as never);
  }

  // ── claim code (staff) ──────────────────────────────────────────────────────────
  /** The patient (or front desk for them) gets a short-lived one-time code to give the outside doctor. Shown once; only its hash is stored. */
  async createClaimCode(tenantId: string, user: JwtUser, patientId: string, ttlHours?: number) {
    const patient = await this.prisma.patient.findFirst({ where: { id: patientId, tenantId, deletedAt: null }, select: { id: true, isSample: true } });
    if (!patient) throw new NotFoundException("Patient not found");
    if (patient.isSample) throw new ConflictException({ message: "Sample patients cannot receive outside orders", errorCode: "EXTERNAL_SAMPLE_PATIENT" });
    const hours = Math.min(Math.max(Math.floor(Number(ttlHours) || CLAIM_CODE_DEFAULT_TTL_HOURS), 1), CLAIM_CODE_MAX_TTL_HOURS);
    const active = await this.prisma.externalLabClaimCode.count({ where: { tenantId, patientId, consumedAt: null, expiresAt: { gt: new Date() } } });
    if (active >= CLAIM_CODE_MAX_ACTIVE_PER_PATIENT) throw new HttpException({ message: "This patient already has the maximum number of open codes", errorCode: "CLAIM_CODE_LIMIT" }, HttpStatus.TOO_MANY_REQUESTS);
    const code = newClaimCode();
    const expiresAt = new Date(Date.now() + hours * 3_600_000);
    await this.prisma.externalLabClaimCode.create({ data: { tenantId, patientId, codeHash: hashClaimCode(normaliseClaimCode(code)!), createdByUserId: user.userId, expiresAt } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "LAB_EXTERNAL_CLAIM_CODE_CREATED", resource: "Patient", resourceId: patientId, metadata: { expiresAt: expiresAt.toISOString() } });
    return { code, expiresAt, note: "Give this code to the outside doctor. It works once and is not shown again." };
  }

  // ── door 1: external doctor (signed intake) ─────────────────────────────────────
  async intakeFromDoctor(partner: IntakePartner, rawBody: unknown) {
    const input = parseDoctorIntake(rawBody);
    const body = (rawBody && typeof rawBody === "object" ? rawBody : {}) as Record<string, unknown>;
    const digest = externalContentDigest({ source: "EXTERNAL_DOCTOR", doctor: { name: input.doctor.name, licenceNo: input.doctor.licenceNo, facility: input.doctor.facility }, tests: input.tests, priority: input.priority, clinicalInfo: input.clinicalInfo, orderDate: input.orderDate });
    const where = { tenantId: partner.tenantId, source: ExternalLabOrderSource.EXTERNAL_DOCTOR, partnerKeyId: partner.keyId, idempotencyKey: input.idempotencyKey };
    const prior = await this.prisma.externalLabOrder.findFirst({ where });
    if (prior) {
      if (prior.contentSha256 !== digest) throw new ConflictException({ message: "This idempotencyKey was already used for a different order", errorCode: "INTAKE_IDEMPOTENCY_CONFLICT" });
      return { replayed: true, ...this.ack(prior) };
    }
    const normal = normaliseClaimCode(body.patientCode);
    if (!normal) throw invalidCode();
    const claim = await this.prisma.externalLabClaimCode.findUnique({ where: { codeHash: hashClaimCode(normal) } });
    // unknown, another organisation's, expired, used and deleted-patient all look the same
    if (!claim || claim.tenantId !== partner.tenantId || claim.consumedAt || claim.expiresAt <= new Date()) throw invalidCode();
    const patient = await this.prisma.patient.findFirst({ where: { id: claim.patientId, tenantId: partner.tenantId, deletedAt: null }, select: { id: true, isSample: true } });
    if (!patient || patient.isSample) throw invalidCode();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const use = await tx.externalLabClaimCode.updateMany({ where: { id: claim.id, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
        if (use.count !== 1) throw invalidCode(); // a concurrent request used it first
        const created = await tx.externalLabOrder.create({
          data: {
            tenantId: partner.tenantId, patientId: patient.id, source: ExternalLabOrderSource.EXTERNAL_DOCTOR, partnerKeyId: partner.keyId, idempotencyKey: input.idempotencyKey,
            doctorName: input.doctor.name, doctorLicenceNo: input.doctor.licenceNo, facilityName: input.doctor.facility ?? null, tests: input.tests as unknown as Prisma.InputJsonValue,
            priority: input.priority, clinicalInfo: input.clinicalInfo ?? null, orderDate: input.orderDate ? new Date(`${input.orderDate}T00:00:00Z`) : null, contentSha256: digest,
          },
        });
        await tx.externalLabClaimCode.update({ where: { id: claim.id }, data: { consumedOrderId: created.id } });
        await tx.auditLog.create({ data: { tenantId: partner.tenantId, actorId: null, clinicId: null, patientId: patient.id, action: "LAB_EXTERNAL_ORDER_RECEIVED", resource: "ExternalLabOrder", resourceId: created.id, metadata: { source: "EXTERNAL_DOCTOR", partnerKeyId: partner.keyId, tests: input.tests.length, verification: "UNVERIFIED" } } });
        return created;
      });
      return { replayed: false, ...this.ack(row) };
    } catch (e) {
      // two identical requests racing past the replay check: the loser returns the winner's record
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.externalLabOrder.findFirst({ where });
        if (again && again.contentSha256 === digest) return { replayed: true, ...this.ack(again) };
      }
      throw e;
    }
  }

  private ack(r: Row) {
    return { id: r.id, status: r.status, verification: "UNVERIFIED" as const, receivedAt: r.receivedAt, note: EXTERNAL_UNVERIFIED_NOTE };
  }

  // ── door 2: the patient's own upload (relayed by the signed marketplace client) ─
  async uploadFromPatient(patientId: string, rawBody: unknown) {
    const b = (rawBody && typeof rawBody === "object" ? rawBody : {}) as Record<string, unknown>;
    const key = clean(b.idempotencyKey, 120);
    if (!key || key.length < 8) throw new BadRequestException({ message: "idempotencyKey (8 to 120 characters) is required", errorCode: "UPLOAD_IDEMPOTENCY_KEY" });
    const file = decodeUpload(b.contentBase64);
    const tests = parseExternalTests(b.tests, false);
    const doctorName = clean(b.doctorName, 200);
    const facilityName = clean(b.facilityName, 200);
    const patientNote = clean(b.note, 500);
    let orderDate: Date | null = null;
    if (b.orderDate !== undefined && b.orderDate !== null && b.orderDate !== "") {
      if (typeof b.orderDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.orderDate) || Number.isNaN(Date.parse(`${b.orderDate}T00:00:00Z`)) || Date.parse(`${b.orderDate}T00:00:00Z`) > Date.now() + 86_400_000) throw new BadRequestException({ message: "orderDate must be a past date as YYYY-MM-DD", errorCode: "UPLOAD_DATE" });
      orderDate = new Date(`${b.orderDate}T00:00:00Z`);
    }
    const patient = await this.prisma.patient.findFirst({ where: { id: patientId, deletedAt: null }, select: { id: true, tenantId: true, isSample: true } });
    if (!patient || patient.isSample) throw new NotFoundException({ message: "Patient not found", errorCode: "UPLOAD_PATIENT_NOT_FOUND" });
    const digest = externalContentDigest({ source: "PATIENT_UPLOAD", doctor: { name: doctorName, facility: facilityName }, tests, orderDate: orderDate?.toISOString().slice(0, 10), documentSha256: file.sha256 });
    const partnerKeyId = `patient:${patient.id}`;
    const where = { tenantId: patient.tenantId, source: ExternalLabOrderSource.PATIENT_UPLOAD, partnerKeyId, idempotencyKey: key };
    const prior = await this.prisma.externalLabOrder.findFirst({ where });
    if (prior) {
      if (prior.contentSha256 !== digest) throw new ConflictException({ message: "This idempotencyKey was already used for a different upload", errorCode: "UPLOAD_IDEMPOTENCY_CONFLICT" });
      return { replayed: true, ...this.ack(prior) };
    }
    const rl = await this.limiter.hit(`labext:upload:${patient.id}`, EXTERNAL_UPLOADS_PER_DAY, 86_400_000);
    if (!rl.ok) throw new HttpException({ message: "Too many uploads today", errorCode: "UPLOAD_RATE_LIMITED", retryAfterSec: rl.retryAfterSec }, HttpStatus.TOO_MANY_REQUESTS);
    if ((await this.prisma.externalLabOrder.count({ where: { tenantId: patient.tenantId, patientId: patient.id, status: ExternalLabOrderStatus.RECEIVED } })) >= EXTERNAL_OPEN_PER_PATIENT) {
      throw new ConflictException({ message: "Too many uploads are waiting for review", errorCode: "UPLOAD_BACKLOG" });
    }
    if (!this.blobs) throw new UnprocessableEntityException({ message: "File storage is not available", errorCode: "UPLOAD_STORAGE_UNAVAILABLE" });
    const id = `ext${randomBytes(12).toString("hex")}`;
    const documentKey = `${patient.tenantId}/lab-external/${id}.${file.type.ext}`;
    await this.blobs.put("patients", documentKey, file.bytes, file.type.mime);
    try {
      const row = await this.prisma.externalLabOrder.create({
        data: {
          id, tenantId: patient.tenantId, patientId: patient.id, source: ExternalLabOrderSource.PATIENT_UPLOAD, partnerKeyId, idempotencyKey: key,
          doctorName: doctorName ?? null, facilityName: facilityName ?? null, tests: tests as unknown as Prisma.InputJsonValue, patientNote: patientNote ?? null, orderDate,
          documentKey, documentMime: file.type.mime, documentBytes: file.bytes.length, documentSha256: file.sha256, contentSha256: digest,
        },
      });
      await this.audit.recordEvent({ tenantId: patient.tenantId, actorId: null, clinicId: null, action: "LAB_EXTERNAL_ORDER_RECEIVED", resource: "ExternalLabOrder", resourceId: row.id, metadata: { source: "PATIENT_UPLOAD", bytes: file.bytes.length, mime: file.type.mime, verification: "UNVERIFIED" } });
      return { replayed: false, ...this.ack(row) };
    } catch (e) {
      await this.blobs.deleteObject("patients", documentKey).catch(() => undefined);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.externalLabOrder.findFirst({ where });
        if (again && again.contentSha256 === digest) return { replayed: true, ...this.ack(again) };
      }
      throw e;
    }
  }

  // ── staff review ────────────────────────────────────────────────────────────────
  async list(tenantId: string, opts: { status?: string; patientId?: string; limit?: number } = {}) {
    const status = opts.status && (Object.values(ExternalLabOrderStatus) as string[]).includes(opts.status) ? (opts.status as ExternalLabOrderStatus) : undefined;
    const rows = await this.prisma.externalLabOrder.findMany({ where: { tenantId, ...(status ? { status } : {}), ...(opts.patientId ? { patientId: opts.patientId } : {}) }, orderBy: { receivedAt: "desc" }, take: Math.min(Math.max(opts.limit ?? 100, 1), 200), include: { patient: { select: { firstNameEn: true, lastNameEn: true } } } });
    return rows.map((r) => ({ ...presentExternal(r), patientName: `${r.patient.firstNameEn} ${r.patient.lastNameEn}`.trim() }));
  }

  private async load(tenantId: string, id: string) {
    const r = await this.prisma.externalLabOrder.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException({ message: "External order not found", errorCode: "EXTERNAL_ORDER_NOT_FOUND" });
    return r;
  }

  async get(tenantId: string, id: string) {
    return presentExternal(await this.load(tenantId, id));
  }

  async document(tenantId: string, user: JwtUser, id: string): Promise<{ stream: Readable; mime: string; filename: string }> {
    const r = await this.load(tenantId, id);
    if (!r.documentKey || !this.blobs) throw new NotFoundException({ message: "No document", errorCode: "EXTERNAL_ORDER_NO_DOCUMENT" });
    const stream = await this.blobs.getReadStream("patients", r.documentKey);
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "LAB_EXTERNAL_DOCUMENT_VIEWED", resource: "ExternalLabOrder", resourceId: r.id });
    return { stream, mime: r.documentMime ?? "application/octet-stream", filename: `external-order-${r.id}.${(r.documentMime ?? "").includes("pdf") ? "pdf" : (r.documentMime ?? "").includes("png") ? "png" : "jpg"}` };
  }

  async reject(tenantId: string, user: JwtUser, id: string, reason: string) {
    const text = clean(reason, 500);
    if (!text || text.length < 3) throw new BadRequestException({ message: "A reason is required", errorCode: "EXTERNAL_REJECT_REASON_REQUIRED" });
    await this.load(tenantId, id);
    const r = await this.prisma.externalLabOrder.updateMany({ where: { id, tenantId, status: ExternalLabOrderStatus.RECEIVED }, data: { status: ExternalLabOrderStatus.REJECTED, rejectReason: text, reviewedByUserId: user.userId, reviewedAt: new Date() } });
    if (r.count !== 1) throw new ConflictException({ message: "This order was already handled", errorCode: "EXTERNAL_ORDER_NOT_OPEN" });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "LAB_EXTERNAL_ORDER_REJECTED", resource: "ExternalLabOrder", resourceId: id });
    return this.get(tenantId, id);
  }

  /**
   * A Clinic doctor takes responsibility: a normal DRAFT lab order is made with the tests (the doctor may correct them). Nothing is sent anywhere. The draft is issued through the normal
   * route, so the verified-prescriber gate, the patient's consent, the restricted-test policy and the duplicate check all apply, and the snapshot records that it derives from an UNVERIFIED outside order.
   */
  async adopt(tenantId: string, user: JwtUser, id: string, body: { clinicId: string; tests?: unknown; priority?: "ROUTINE" | "URGENT" | "STAT"; clinicalInfo?: string }) {
    const ext = await this.load(tenantId, id);
    if (ext.status !== ExternalLabOrderStatus.RECEIVED) throw new ConflictException({ message: "This order was already handled", errorCode: "EXTERNAL_ORDER_NOT_OPEN" });
    const tests = body.tests !== undefined ? parseExternalTests(body.tests, true) : (ext.tests as unknown as ExternalTest[]);
    if (!tests.length) throw new UnprocessableEntityException({ message: "This upload has no tests yet: type the tests from the document", errorCode: "EXTERNAL_ORDER_NO_TESTS" });
    const claimed = await this.prisma.externalLabOrder.updateMany({ where: { id, tenantId, status: ExternalLabOrderStatus.RECEIVED }, data: { status: ExternalLabOrderStatus.ADOPTED, reviewedByUserId: user.userId, reviewedAt: new Date() } });
    if (claimed.count !== 1) throw new ConflictException({ message: "This order was already handled", errorCode: "EXTERNAL_ORDER_NOT_OPEN" });
    try {
      const draft = await this.orders.createDraft(tenantId, user, {
        clinicId: body.clinicId, patientId: ext.patientId, priority: body.priority ?? ((ext.priority as "ROUTINE" | "URGENT" | "STAT" | null) ?? "ROUTINE"),
        clinicalInfo: body.clinicalInfo ?? ext.clinicalInfo ?? undefined,
        tests: tests.map((t) => ({ nameEn: t.nameEn, ...(t.code ? { code: t.code } : {}), ...(t.loincNum ? { loincNum: t.loincNum } : {}), ...(t.nameAr ? { nameAr: t.nameAr } : {}) })),
      });
      await this.prisma.clinicalOrder.update({ where: { id: draft.id }, data: { adoptedFromExternalId: ext.id } });
      await this.prisma.externalLabOrder.update({ where: { id }, data: { adoptedOrderId: draft.id } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: body.clinicId, action: "LAB_EXTERNAL_ORDER_ADOPTED", resource: "ExternalLabOrder", resourceId: id, metadata: { draftOrderId: draft.id, tests: tests.length } });
      return { externalOrderId: id, draftOrderId: draft.id, note: "A draft order was created. It must be issued by a verified doctor like any other order." };
    } catch (e) {
      await this.prisma.externalLabOrder.updateMany({ where: { id, tenantId, status: ExternalLabOrderStatus.ADOPTED, adoptedOrderId: null }, data: { status: ExternalLabOrderStatus.RECEIVED, reviewedByUserId: null, reviewedAt: null } });
      throw e;
    }
  }
}
