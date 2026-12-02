import { randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ErxPrescriberGate, Prisma, RadiologyReferralDocStatus, RadiologyReferralStatus, RecordShareScope, UserRole, type PrismaClient } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { effectiveRoles, isTenantOwnerPrincipal } from "../common/effective-roles";
import { RecordShareService } from "../marketplace/record-share.service";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { OUTBOX_EVENT } from "../messaging/outbox-event-types.contract";
import { PrismaService } from "../prisma/prisma.service";
import { assessPrescriber, PRACTITIONER_NOT_VERIFIED, prescriberEligibility, type PrescriberIneligibleReason } from "./erx-prescriber-gate";
import {
  RADIOLOGY_CANCEL_REASONS,
  RADIOLOGY_LATERALITIES,
  RADIOLOGY_MODALITIES,
  RADIOLOGY_PRIORITIES,
  RADIOLOGY_SUPERSEDE_REASONS,
  buildRadiologySnapshotContent,
  digestOfRadiologyContent,
  inferRadiologySupersedeReason,
  overlappingExams,
  radiologyReferralCancelledData,
  radiologyReferralIssuedData,
  radiologyReferralSupersededData,
  radiologyReferralValidUntil,
  radiologySnapshotIntegrityOk,
  type RadiologyCancelReason,
  type RadiologyExam,
  type RadiologyLaterality,
  type RadiologyModality,
  type RadiologyPriority,
  type RadiologySnapshotContent,
  type RadiologySupersedeReason,
} from "./radiology-referral-snapshot";
import { hashRxToken, rxWebBase } from "./rx-verification-token";

export const RADIOLOGY_GATE_SETTING_KEY = "radiology_referrals.require_verified_prescriber";

export type RadiologyReferralInput = {
  clinicId: string;
  patientId: string;
  encounterId?: string;
  modality?: RadiologyModality;
  priority?: RadiologyPriority;
  clinicalInfo?: string;
  preferredCentreId?: string | null;
  preferredCentreName?: string | null;
  exams?: Partial<RadiologyExam>[];
};

type Tx = Prisma.TransactionClient;
const isSupervisor = (u: JwtUser) => isTenantOwnerPrincipal(u) || effectiveRoles(u).some((r) => r === UserRole.GROUP_ADMIN || r === UserRole.GROUP_SUPERVISOR);

/**
 * Electronic radiology referrals (Radiology programme, Clinic half). Mirrors LabOrdersService: fail-closed prescriber gate (default ENFORCE), patient consent
 * token, immutable hashed snapshot per version written in one row-locked transaction with its outbox event, amend (supersede) and cancel with closed reason
 * codes, tokens revoked for real. The opaque reference (verification token) is returned to the doctor for the patient and is NEVER placed in an event.
 */
@Injectable()
export class RadiologyReferralsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly recordShare: RecordShareService,
    private readonly outbox: OutboxEventService,
  ) {}

  // ── input handling ──────────────────────────────────────────────────────────────
  private normaliseExams(exams: Partial<RadiologyExam>[] | undefined): RadiologyExam[] {
    const out: RadiologyExam[] = [];
    for (const e of exams ?? []) {
      const nameEn = (e.nameEn ?? "").trim();
      if (nameEn.length < 2 || nameEn.length > 200) throw new BadRequestException({ message: "Each examination needs an English name (2 to 200 characters)", errorCode: "RADIOLOGY_EXAM_NAME" });
      if (e.laterality && !RADIOLOGY_LATERALITIES.includes(e.laterality)) throw new BadRequestException({ message: `laterality must be one of ${RADIOLOGY_LATERALITIES.join(", ")}`, errorCode: "RADIOLOGY_LATERALITY" });
      out.push({
        ...(e.code?.trim() ? { code: e.code.trim().slice(0, 64) } : {}),
        nameEn,
        ...(e.nameAr?.trim() ? { nameAr: e.nameAr.trim().slice(0, 200) } : {}),
        ...(e.bodyRegion?.trim() ? { bodyRegion: e.bodyRegion.trim().slice(0, 120) } : {}),
        ...(e.laterality ? { laterality: e.laterality } : {}),
        ...(typeof e.contrast === "boolean" ? { contrast: e.contrast } : {}),
      });
    }
    if (!out.length) throw new BadRequestException({ message: "At least one examination is required", errorCode: "RADIOLOGY_REFERRAL_NO_EXAMS" });
    if (out.length > 20) throw new BadRequestException({ message: "At most 20 examinations per referral", errorCode: "RADIOLOGY_REFERRAL_TOO_MANY_EXAMS" });
    return out;
  }

  private normaliseDetails(body: { modality?: string; priority?: string; clinicalInfo?: string | null }) {
    const modality = body.modality as RadiologyModality | undefined;
    if (!modality || !RADIOLOGY_MODALITIES.includes(modality)) throw new BadRequestException({ message: `modality must be one of ${RADIOLOGY_MODALITIES.join(", ")}`, errorCode: "RADIOLOGY_MODALITY" });
    const priority = (body.priority ?? "ROUTINE") as RadiologyPriority;
    if (!RADIOLOGY_PRIORITIES.includes(priority)) throw new BadRequestException({ message: "priority must be ROUTINE, URGENT or STAT", errorCode: "RADIOLOGY_PRIORITY" });
    const clinicalInfo = body.clinicalInfo?.trim() || null;
    if (clinicalInfo && clinicalInfo.length > 500) throw new BadRequestException({ message: "Clinical information is limited to 500 characters", errorCode: "RADIOLOGY_CLINICAL_INFO_LENGTH" });
    return { modality, priority, clinicalInfo };
  }

  private centre(id: string | null | undefined, name: string | null | undefined) {
    const i = id?.trim() || null;
    if (!i) return { preferredCentreId: null, preferredCentreName: null };
    return { preferredCentreId: i, preferredCentreName: name?.trim() || null };
  }

  // ── draft ───────────────────────────────────────────────────────────────────────
  async createDraft(tenantId: string, user: JwtUser, body: RadiologyReferralInput) {
    const patient = await this.prisma.patient.findFirst({ where: { id: body.patientId, tenantId }, select: { id: true } });
    if (!patient) throw new NotFoundException("Patient not found");
    const clinic = await this.prisma.clinic.findFirst({ where: { id: body.clinicId, tenantId }, select: { id: true } });
    if (!clinic) throw new NotFoundException("Clinic not found");
    if (body.encounterId) {
      const enc = await this.prisma.encounter.findFirst({ where: { id: body.encounterId, tenantId, patientId: body.patientId }, select: { id: true } });
      if (!enc) throw new NotFoundException("Encounter not found");
    }
    const d = this.normaliseDetails(body);
    const exams = this.normaliseExams(body.exams);
    return this.prisma.radiologyReferral.create({
      data: {
        tenantId, clinicId: body.clinicId, patientId: body.patientId, encounterId: body.encounterId ?? null, createdByUserId: user.userId,
        status: RadiologyReferralStatus.DRAFT, modality: d.modality, priority: d.priority, clinicalInfo: d.clinicalInfo, exams: exams as unknown as Prisma.InputJsonValue,
        ...this.centre(body.preferredCentreId, body.preferredCentreName),
      },
    });
  }

  async updateDraft(tenantId: string, user: JwtUser, id: string, body: Partial<RadiologyReferralInput>) {
    const r = await this.load(tenantId, id);
    this.assertMayChange(user, r);
    if (r.status !== RadiologyReferralStatus.DRAFT) throw new ConflictException({ message: "Only a referral that has not been issued can be edited here; amend an issued referral instead", errorCode: "RADIOLOGY_REFERRAL_NOT_DRAFT" });
    const d = this.normaliseDetails({ modality: body.modality ?? r.modality, priority: body.priority ?? r.priority, clinicalInfo: body.clinicalInfo !== undefined ? body.clinicalInfo : r.clinicalInfo });
    const exams = body.exams ? this.normaliseExams(body.exams) : undefined;
    const centre = body.preferredCentreId !== undefined ? this.centre(body.preferredCentreId, body.preferredCentreName) : {};
    await this.prisma.radiologyReferral.update({ where: { id }, data: { modality: d.modality, priority: d.priority, clinicalInfo: d.clinicalInfo, ...(exams ? { exams: exams as unknown as Prisma.InputJsonValue } : {}), ...centre } });
    return this.get(tenantId, id);
  }

  private async load(tenantId: string, id: string) {
    const r = await this.prisma.radiologyReferral.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException("Radiology referral not found");
    return r;
  }

  /** The ordering doctor or a supervisor may change or cancel a referral (same rule as the lab order and Rx cancel). */
  private assertMayChange(user: JwtUser, r: { createdByUserId: string | null }) {
    if (!isSupervisor(user) && r.createdByUserId !== user.userId) throw new ForbiddenException({ message: "Only the ordering doctor or a supervisor can change this referral", errorCode: "RADIOLOGY_REFERRAL_NOT_OWNER" });
  }

  // ── gate ────────────────────────────────────────────────────────────────────────
  /** Same rule as the Rx / lab gate (assessPrescriber), with its own setting: Tenant.radiologyReferralRequireVerifiedPrescriber, default ENFORCE (fail-closed). */
  private async applyGate(tenantId: string, clinicId: string, referralId: string, actor: JwtUser, step: "ISSUE" | "AMEND") {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { radiologyReferralRequireVerifiedPrescriber: true } });
    const mode = t?.radiologyReferralRequireVerifiedPrescriber ?? ErxPrescriberGate.ENFORCE;
    const elig = await prescriberEligibility(this.prisma, tenantId, actor.userId);
    const verification = elig.eligible ? "VERIFIED" : `${elig.status}:${elig.reason}`;
    if (elig.eligible || mode === ErxPrescriberGate.OFF) return { verification, warnings: [] as { code: string; reason: PrescriberIneligibleReason }[] };
    if (mode === ErxPrescriberGate.ENFORCE) {
      throw new ForbiddenException({ message: "The referring clinician must be verified before issuing an electronic radiology referral", errorCode: PRACTITIONER_NOT_VERIFIED, reason: elig.reason });
    }
    await this.audit.recordEvent({ tenantId, actorId: actor.userId, clinicId, action: "RADIOLOGY_REFERRAL_PRESCRIBER_NOT_VERIFIED_WARN", resource: "RadiologyReferral", resourceId: referralId, metadata: { setting: RADIOLOGY_GATE_SETTING_KEY, mode, step, reason: elig.reason, status: elig.status } });
    return { verification, warnings: [{ code: PRACTITIONER_NOT_VERIFIED, reason: elig.reason }] };
  }

  private async prescriberIdentity(tenantId: string, userId: string) {
    const [user, ver] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: userId, tenantId }, select: { displayName: true, profession: true } }),
      this.prisma.clinicianVerification.findFirst({ where: { userId, tenantId }, select: { status: true, verifiedProfession: true, nextReverifyAt: true, syndicateNumber: true, verifiedSpecialty: true, specialty: true } }),
    ]);
    if (!user) throw new NotFoundException("Prescriber not found");
    const licenceNo =
      ver?.syndicateNumber?.trim() ||
      (await this.prisma.professionalRegistration.findFirst({ where: { userId, tenantId }, orderBy: { createdAt: "asc" }, select: { registrationNumber: true } }))?.registrationNumber?.trim() ||
      null;
    const elig = assessPrescriber(ver, user.profession ?? null);
    return { userId, displayName: user.displayName, licenceNo, licenceVerified: elig.eligible, profession: user.profession ?? null, specialty: ver?.verifiedSpecialty ?? ver?.specialty ?? null } as const;
  }

  // ── duplicates ──────────────────────────────────────────────────────────────────
  /** Open referrals of the same patient and modality that already cover any of these examinations (issued, not expired, not cancelled). */
  async findDuplicates(db: Pick<PrismaClient, "radiologyReferral"> | Tx, tenantId: string, patientId: string, modality: string, exams: RadiologyExam[], excludeId?: string) {
    const now = new Date();
    const open = await db.radiologyReferral.findMany({
      where: {
        tenantId, patientId, modality, status: RadiologyReferralStatus.ISSUED, ...(excludeId ? { id: { not: excludeId } } : {}),
        snapshots: { some: { status: RadiologyReferralDocStatus.ISSUED, validUntil: { gt: now } } },
      },
      orderBy: { createdAt: "desc" },
    });
    const hits: { referralId: string; overlap: string[] }[] = [];
    for (const o of open) {
      const ov = overlappingExams(exams, o.exams as unknown as RadiologyExam[]);
      if (ov.length) hits.push({ referralId: o.id, overlap: ov.map((x) => x.nameEn) });
    }
    return hits;
  }

  // ── issue ───────────────────────────────────────────────────────────────────────
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "RadiologyReferral" WHERE id = ${id} FOR UPDATE`;
  }

  verifyUrl(raw: string): string {
    return `${rxWebBase()}/radiology-referral/${encodeURIComponent(raw)}`;
  }

  /**
   * Issue: gate, consent, duplicate check, then in one transaction (row-locked) the immutable snapshot v1, the opaque reference (token, hash only stored), the referral
   * state and the RadiologyReferralIssued outbox event. Issuing twice returns the same version and writes nothing new.
   */
  async issue(tenantId: string, user: JwtUser, id: string, opts: { acknowledgeDuplicates?: boolean } = {}) {
    const first = await this.load(tenantId, id);
    this.assertMayChange(user, first);
    if (first.status === RadiologyReferralStatus.ISSUED && first.version >= 1) return this.issuedView(tenantId, first.id, true);
    if (first.status === RadiologyReferralStatus.CANCELLED) throw new ConflictException({ message: "This referral was cancelled", errorCode: "RADIOLOGY_REFERRAL_CANCELLED" });
    const gate = await this.applyGate(tenantId, first.clinicId, first.id, user, "ISSUE");
    return this.write(tenantId, user, id, "ISSUE", gate, opts);
  }

  async amend(tenantId: string, user: JwtUser, id: string, body: Partial<RadiologyReferralInput> & { reasonCode?: RadiologySupersedeReason; acknowledgeDuplicates?: boolean }) {
    const r = await this.load(tenantId, id);
    this.assertMayChange(user, r);
    if (body.reasonCode && !RADIOLOGY_SUPERSEDE_REASONS.includes(body.reasonCode)) throw new BadRequestException({ message: `reasonCode must be one of ${RADIOLOGY_SUPERSEDE_REASONS.join(", ")}`, errorCode: "RADIOLOGY_SUPERSEDE_REASON" });
    const details = this.normaliseDetails({ modality: body.modality ?? r.modality, priority: body.priority ?? r.priority, clinicalInfo: body.clinicalInfo !== undefined ? body.clinicalInfo : r.clinicalInfo });
    const exams = body.exams ? this.normaliseExams(body.exams) : undefined;
    const centre = body.preferredCentreId !== undefined ? this.centre(body.preferredCentreId, body.preferredCentreName) : undefined;
    const gate = await this.applyGate(tenantId, r.clinicId, r.id, user, "AMEND");
    return this.write(tenantId, user, id, "AMEND", gate, { acknowledgeDuplicates: body.acknowledgeDuplicates, amend: { exams, details, centre, reasonCode: body.reasonCode } });
  }

  private async write(
    tenantId: string,
    user: JwtUser,
    id: string,
    mode: "ISSUE" | "AMEND",
    gate: { verification: string; warnings: unknown[] },
    opts: { acknowledgeDuplicates?: boolean; amend?: { exams?: RadiologyExam[]; details: ReturnType<RadiologyReferralsService["normaliseDetails"]>; centre?: { preferredCentreId: string | null; preferredCentreName: string | null }; reasonCode?: RadiologySupersedeReason } },
  ) {
    const consentToken = await this.recordShare.consentTokenFor(tenantId, (await this.load(tenantId, id)).patientId, RecordShareScope.RADIOLOGY_REFERRALS);
    if (!consentToken) throw new ConflictException({ message: "The patient has not consented to share radiology referrals with an imaging centre", errorCode: "RADIOLOGY_REFERRAL_NO_CONSENT" });
    const prescriber = await this.prescriberIdentity(tenantId, user.userId);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const r = await tx.radiologyReferral.findFirst({
        where: { id, tenantId },
        include: { patient: { select: { id: true, firstNameEn: true, lastNameEn: true, isSample: true } }, clinic: { select: { id: true, nameEn: true, nameAr: true } } },
      });
      if (!r) throw new NotFoundException("Radiology referral not found");
      if (mode === "ISSUE") {
        if (r.status === RadiologyReferralStatus.ISSUED && r.version >= 1) return { idempotent: true as const };
        if (r.status === RadiologyReferralStatus.CANCELLED) throw new ConflictException({ message: "This referral was cancelled", errorCode: "RADIOLOGY_REFERRAL_CANCELLED" });
      } else if (r.status !== RadiologyReferralStatus.ISSUED) {
        throw new ConflictException({ message: "Only an issued referral can be amended", errorCode: "RADIOLOGY_REFERRAL_NOT_ISSUED" });
      }
      if (r.patient.isSample) throw new ConflictException({ message: "Sample patients cannot be referred electronically", errorCode: "RADIOLOGY_REFERRAL_SAMPLE" });

      const exams = (mode === "AMEND" && opts.amend?.exams) || this.normaliseExams(r.exams as unknown as Partial<RadiologyExam>[]);
      const details = (mode === "AMEND" && opts.amend?.details) || { modality: r.modality as RadiologyModality, priority: r.priority as RadiologyPriority, clinicalInfo: r.clinicalInfo };
      const centre = (mode === "AMEND" && opts.amend?.centre) || { preferredCentreId: r.preferredCentreId, preferredCentreName: r.preferredCentreName };

      const dups = await this.findDuplicates(tx, tenantId, r.patientId, details.modality, exams, r.id);
      if (dups.length && !opts.acknowledgeDuplicates) throw new ConflictException({ message: "The patient already has an open referral for some of these examinations", errorCode: "RADIOLOGY_REFERRAL_DUPLICATE", duplicates: dups });

      const previous = mode === "AMEND" ? await tx.radiologyReferralSnapshot.findFirst({ where: { referralId: id, status: RadiologyReferralDocStatus.ISSUED }, orderBy: { version: "desc" } }) : null;
      if (mode === "AMEND" && !previous) throw new ConflictException({ message: "Only an issued referral can be amended", errorCode: "RADIOLOGY_REFERRAL_NOT_ISSUED" });
      const version = (previous?.version ?? r.version) + 1;
      const now = new Date();
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { market: { select: { clinicalConfig: true } } } });
      const validUntil = radiologyReferralValidUntil(now, tenant?.market?.clinicalConfig, details.priority);
      const content = buildRadiologySnapshotContent(
        {
          referralId: r.id, issuedAt: now, validUntil, modality: details.modality, priority: details.priority, clinicalInfo: details.clinicalInfo ?? null,
          preferredCentre: centre.preferredCentreId ? { id: centre.preferredCentreId, name: centre.preferredCentreName ?? "" } : null,
          clinic: { id: r.clinic.id, nameEn: r.clinic.nameEn, nameAr: r.clinic.nameAr?.trim() || null },
          patient: { ref: r.patientId, name: `${r.patient.firstNameEn} ${r.patient.lastNameEn}`.trim() },
          prescriber: { ...prescriber }, exams,
        },
        version,
        previous?.digestSha256 ?? null,
      );
      const { canonical, digest } = digestOfRadiologyContent(content);
      const snap = await tx.radiologyReferralSnapshot.create({
        data: { tenantId, referralId: r.id, version, previousSnapshotId: previous?.id ?? null, canonicalJson: canonical, digestSha256: digest, issuedAt: now, validUntil, issuedByUserId: user.userId, prescriberVerification: gate.verification, trustLevel: "PLATFORM_ATTESTED" },
      });
      let supersedeReason: RadiologySupersedeReason | null = null;
      if (previous) {
        const before = (JSON.parse(previous.canonicalJson) as RadiologySnapshotContent).modality;
        supersedeReason = opts.amend?.reasonCode ?? inferRadiologySupersedeReason(before, details.modality);
        await tx.radiologyReferralSnapshot.update({ where: { id: previous.id }, data: { status: RadiologyReferralDocStatus.SUPERSEDED, supersededAt: now, supersedeReasonCode: supersedeReason } });
        await tx.radiologyReferralVerificationToken.updateMany({ where: { referralId: id, revokedAt: null }, data: { revokedAt: now, revokeReason: "SUPERSEDED" } });
      }
      // the live row follows the snapshot
      await tx.radiologyReferral.update({
        where: { id },
        data: { status: RadiologyReferralStatus.ISSUED, version, modality: details.modality, priority: details.priority, clinicalInfo: details.clinicalInfo ?? null, exams: exams as unknown as Prisma.InputJsonValue, ...centre, createdByUserId: r.createdByUserId ?? user.userId },
      });
      // the opaque reference: only its hash is stored; the raw value goes to the doctor for the patient and nowhere else
      const raw = randomBytes(24).toString("base64url");
      await tx.radiologyReferralVerificationToken.create({ data: { tenantId, referralId: id, snapshotId: snap.id, tokenHash: hashRxToken(raw), expiresAt: validUntil, createdByUserId: user.userId } });
      if (previous && supersedeReason) {
        await this.outbox.enqueueEvent(
          { tenantId, type: OUTBOX_EVENT.RADIOLOGY_REFERRAL_SUPERSEDED, aggregateType: "RadiologyReferral", aggregateId: r.id, payload: radiologyReferralSupersededData({ referralId: r.id, version: previous.version, clinicId: r.clinicId, patientRef: r.patientId, reasonCode: supersedeReason, supersededAt: now }) },
          tx,
        );
      }
      const eventId = await this.outbox.enqueueEvent(
        { tenantId, type: OUTBOX_EVENT.RADIOLOGY_REFERRAL_ISSUED, aggregateType: "RadiologyReferral", aggregateId: r.id, payload: radiologyReferralIssuedData({ canonicalJson: canonical, digestSha256: digest, version, issuedAt: now, validUntil, trustLevel: "PLATFORM_ATTESTED" }, { encounterId: r.encounterId, clinicId: r.clinicId, patientRef: r.patientId, consentToken }) },
        tx,
      );
      await tx.auditLog.create({
        data: { tenantId, actorId: user.userId, clinicId: r.clinicId, patientId: r.patientId, action: mode === "ISSUE" ? "RADIOLOGY_REFERRAL_ISSUED" : "RADIOLOGY_REFERRAL_AMENDED", resource: "RadiologyReferral", resourceId: r.id, metadata: { version, digest: digest.slice(0, 12), exams: exams.length, modality: details.modality, outboxEventId: eventId, prescriberVerification: gate.verification, ...(supersedeReason ? { reason: supersedeReason } : {}) } },
      });
      return { idempotent: false as const, version, digest, issuedAt: now, validUntil, verifyToken: raw };
    });
    if (result.idempotent) return this.issuedView(tenantId, id, true);
    return { alreadyIssued: false, referralId: id, version: result.version, digestSha256: result.digest, issuedAt: result.issuedAt, validUntil: result.validUntil, trustLevel: "PLATFORM_ATTESTED" as const, verifyUrl: this.verifyUrl(result.verifyToken), warnings: gate.warnings };
  }

  private async issuedView(tenantId: string, id: string, already: boolean) {
    const snap = await this.prisma.radiologyReferralSnapshot.findFirst({ where: { tenantId, referralId: id, status: RadiologyReferralDocStatus.ISSUED }, orderBy: { version: "desc" } });
    if (!snap) throw new ConflictException({ message: "No issued version", errorCode: "RADIOLOGY_REFERRAL_NOT_ISSUED" });
    return { alreadyIssued: already, referralId: id, version: snap.version, digestSha256: snap.digestSha256, issuedAt: snap.issuedAt, validUntil: snap.validUntil, trustLevel: "PLATFORM_ATTESTED" as const, verifyUrl: null as string | null, warnings: [] as unknown[] };
  }

  // ── cancel ──────────────────────────────────────────────────────────────────────
  async cancel(tenantId: string, user: JwtUser, id: string, body: { reasonCode?: RadiologyCancelReason; reason?: string }) {
    const reasonCode = (body.reasonCode ?? "OTHER") as RadiologyCancelReason;
    if (!RADIOLOGY_CANCEL_REASONS.includes(reasonCode)) throw new BadRequestException({ message: `reasonCode must be one of ${RADIOLOGY_CANCEL_REASONS.join(", ")}`, errorCode: "RADIOLOGY_CANCEL_REASON" });
    const reason = (body.reason ?? "").trim();
    if (reason.length < 3) throw new BadRequestException({ message: "A cancellation reason is required", errorCode: "RADIOLOGY_CANCEL_REASON_REQUIRED" });
    if (reason.length > 500) throw new BadRequestException({ message: "The reason is limited to 500 characters", errorCode: "RADIOLOGY_CANCEL_REASON_LENGTH" });
    const first = await this.load(tenantId, id);
    this.assertMayChange(user, first);
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const r = await tx.radiologyReferral.findFirst({ where: { id, tenantId } });
      if (!r) throw new NotFoundException("Radiology referral not found");
      if (r.status === RadiologyReferralStatus.CANCELLED) return { cancelled: true, alreadyCancelled: true, version: r.version, revokedTokens: 0 };
      if (r.status !== RadiologyReferralStatus.ISSUED) {
        // never issued: a plain draft is cancelled locally, nothing was sent to an imaging centre
        await tx.radiologyReferral.update({ where: { id }, data: { status: RadiologyReferralStatus.CANCELLED } });
        return { cancelled: true, alreadyCancelled: false, version: 0, revokedTokens: 0 };
      }
      const snap = await tx.radiologyReferralSnapshot.findFirst({ where: { referralId: id, status: RadiologyReferralDocStatus.ISSUED }, orderBy: { version: "desc" } });
      if (!snap) throw new ConflictException({ message: "No issued version", errorCode: "RADIOLOGY_REFERRAL_NOT_ISSUED" });
      const now = new Date();
      await tx.radiologyReferralSnapshot.update({ where: { id: snap.id }, data: { status: RadiologyReferralDocStatus.CANCELLED, cancelledAt: now, cancelledByUserId: user.userId, cancelReasonCode: reasonCode, cancelReason: reason } });
      const tok = await tx.radiologyReferralVerificationToken.updateMany({ where: { referralId: id, revokedAt: null }, data: { revokedAt: now, revokeReason: "CANCELLED" } });
      await tx.radiologyReferral.update({ where: { id }, data: { status: RadiologyReferralStatus.CANCELLED } });
      const eventId = await this.outbox.enqueueEvent(
        { tenantId, type: OUTBOX_EVENT.RADIOLOGY_REFERRAL_CANCELLED, aggregateType: "RadiologyReferral", aggregateId: r.id, payload: radiologyReferralCancelledData({ referralId: r.id, version: snap.version, clinicId: r.clinicId, patientRef: r.patientId, reasonCode, cancelledAt: now }) },
        tx,
      );
      await tx.auditLog.create({ data: { tenantId, actorId: user.userId, clinicId: r.clinicId, patientId: r.patientId, action: "RADIOLOGY_REFERRAL_CANCELLED", resource: "RadiologyReferral", resourceId: r.id, metadata: { version: snap.version, reasonCode, outboxEventId: eventId } } });
      return { cancelled: true, alreadyCancelled: false, version: snap.version, revokedTokens: tok.count };
    });
  }

  // ── reads ───────────────────────────────────────────────────────────────────────
  async list(tenantId: string, opts: { patientId?: string; encounterId?: string; status?: string; limit?: number }) {
    const status = opts.status && (Object.values(RadiologyReferralStatus) as string[]).includes(opts.status) ? (opts.status as RadiologyReferralStatus) : undefined;
    const rows = await this.prisma.radiologyReferral.findMany({
      where: { tenantId, ...(opts.patientId ? { patientId: opts.patientId } : {}), ...(opts.encounterId ? { encounterId: opts.encounterId } : {}), ...(status ? { status } : {}) },
      include: { patient: { select: { id: true, firstNameEn: true, lastNameEn: true } }, snapshots: { orderBy: { version: "desc" }, take: 1, select: { version: true, validUntil: true, status: true, digestSha256: true } } },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(opts.limit ?? 100, 1), 200),
    });
    const now = Date.now();
    return rows.map((o) => {
      const s = o.snapshots[0];
      return { ...o, snapshots: undefined, snapshot: s ? { ...s, expired: s.status === "ISSUED" && s.validUntil.getTime() <= now } : null };
    });
  }

  async get(tenantId: string, id: string) {
    const o = await this.prisma.radiologyReferral.findFirst({
      where: { id, tenantId },
      include: { patient: { select: { id: true, firstNameEn: true, lastNameEn: true } }, snapshots: { orderBy: { version: "desc" } } },
    });
    if (!o) throw new NotFoundException("Radiology referral not found");
    const now = Date.now();
    return {
      ...o,
      snapshots: o.snapshots.map((s) => ({
        id: s.id, version: s.version, status: s.status, issuedAt: s.issuedAt, validUntil: s.validUntil, expired: s.status === "ISSUED" && s.validUntil.getTime() <= now,
        digestSha256: s.digestSha256, trustLevel: s.trustLevel, prescriberVerification: s.prescriberVerification, supersededAt: s.supersededAt, supersedeReasonCode: s.supersedeReasonCode,
        cancelledAt: s.cancelledAt, cancelReasonCode: s.cancelReasonCode, integrityOk: radiologySnapshotIntegrityOk(s),
      })),
    };
  }

  /** Public verification of an issued referral version by its opaque reference. Uniform not-found for unknown/malformed tokens; a valid token reveals only its state, initials and examination names. */
  async verifyPublic(token: string) {
    const notFound = () => new NotFoundException({ message: "Radiology referral not found", errorCode: "RADIOLOGY_REFERRAL_NOT_FOUND" });
    if (!token || token.length < 20 || token.length > 80 || !/^[A-Za-z0-9_-]+$/.test(token)) throw notFound();
    const row = await this.prisma.radiologyReferralVerificationToken.findUnique({ where: { tokenHash: hashRxToken(token) }, include: { snapshot: true } });
    if (!row) throw notFound();
    const now = new Date();
    let status: "VALID" | "EXPIRED" | "CANCELLED" | "SUPERSEDED" = "VALID";
    if (row.revokedAt) status = row.revokeReason === "SUPERSEDED" ? "SUPERSEDED" : "CANCELLED";
    else if (row.expiresAt <= now || row.snapshot.validUntil <= now) status = "EXPIRED";
    if (!radiologySnapshotIntegrityOk(row.snapshot)) throw notFound(); // a tampered record is never presented as valid
    await this.prisma.radiologyReferralVerificationToken.update({ where: { id: row.id }, data: { viewCount: { increment: 1 }, lastViewedAt: now } }).catch(() => undefined);
    const c = JSON.parse(row.snapshot.canonicalJson) as RadiologySnapshotContent;
    const initials = c.patient.name.split(/\s+/).filter(Boolean).map((p) => p[0]!.toUpperCase()).join(".");
    return {
      status, version: row.snapshot.version, digestShort: row.snapshot.digestSha256.slice(0, 12), trustLevel: row.snapshot.trustLevel,
      trustNote: "Attested by the platform; not a legal signature",
      clinicName: c.clinic.nameEn, referrerName: c.prescriber.displayName, patientInitials: initials, issuedOn: row.snapshot.issuedAt.toISOString().slice(0, 10), validUntil: row.snapshot.validUntil.toISOString().slice(0, 10),
      modality: c.modality, priority: c.priority, exams: c.exams.map((e) => e.nameEn),
    };
  }
}
