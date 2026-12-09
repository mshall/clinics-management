import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ForbiddenException, GoneException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { encryptJson, decryptJson } from "../common/pii-crypto";
import { hasAnyRole } from "../common/effective-roles";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import { appendCheckinLink, phoneLast4, prearrivalPublicUrl, prearrivalReady, prearrivalSteps, type PrearrivalSteps } from "./prearrival";

export const PREARRIVAL_FLAG = "clinic.prearrival_checkin";
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DESK_ROLES = [UserRole.RECEPTIONIST, UserRole.CLINIC_ADMIN, UserRole.GROUP_ADMIN, UserRole.BRANCH_MANAGER, UserRole.CLINIC_ASSISTANT, UserRole.PHYSICIAN, UserRole.NURSE];

type Row = {
  id: string;
  tenantId: string;
  appointmentId: string;
  tokenCiphertext: string;
  expiresAt: Date;
  detailsConfirmedAt: Date | null;
  consentSignedAt: Date | null;
  consentSignerName: string | null;
  onMyWayAt: Date | null;
};

/**
 * CM11 (founder-approved, flag clinic.prearrival_checkin, launch-locked OFF).
 * Flag OFF: no link is minted and reminder text is unchanged. The paper and desk check-in paths stay.
 * The public page is a secret link: clinic name, first name, last four phone digits, and the checklist. No national id.
 */
@Injectable()
export class PrearrivalService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly flags?: FeatureFlagsService) {}

  /** Path or absolute URL for the reminder. Null while the flag is OFF (the caller must not change the message). */
  async reminderUrl(tenantId: string, appointmentId: string): Promise<string | null> {
    if (this.flags && !(await this.flags.isEnabled(tenantId, PREARRIVAL_FLAG))) return null;
    const token = await this.ensureToken(tenantId, appointmentId);
    return token ? prearrivalPublicUrl(token) : null;
  }

  /**
   * Public facade for the messaging module: the reminder text with the check-in link appended in the patient's language.
   * Flag OFF (or no token): the text is returned unchanged, so callers never need prearrival internals.
   */
  async reminderBody(tenantId: string, appointmentId: string, body: string, language: "ar" | "en"): Promise<string> {
    const link = await this.reminderUrl(tenantId, appointmentId);
    return appendCheckinLink(body, link, language === "ar" ? "تسجيل الوصول قبل الحضور" : "Check in before you arrive");
  }

  async desk(tenantId: string, user: JwtUser, clinicId: string, date: string) {
    await this.gate(tenantId, user);
    if (!DATE.test(date ?? "")) throw new NotFoundException("Clinic not found");
    const clinic = await this.prisma.clinic.findFirst({ where: { id: clinicId, tenantId }, select: { id: true, timezone: true } });
    if (!clinic) throw new NotFoundException("Clinic not found");
    const zone = clinic.timezone?.trim() || "UTC";
    const start = DateTime.fromISO(date, { zone }).startOf("day");
    if (!start.isValid) throw new NotFoundException("Clinic not found");
    const appts = await this.prisma.appointment.findMany({
      where: { tenantId, clinicId, startsAt: { gte: start.toUTC().toJSDate(), lt: start.plus({ days: 1 }).toUTC().toJSDate() }, status: { in: ["SCHEDULED", "CONFIRMED"] } },
      select: { id: true, startsAt: true, patient: { select: { id: true, firstNameEn: true, lastNameEn: true, firstNameAr: true, lastNameAr: true } }, prearrival: true },
      orderBy: { startsAt: "asc" },
      take: 200,
    });
    const openByPatient = await this.openForms(tenantId, appts.map((a) => a.patient.id));
    return {
      clinicId,
      date,
      items: appts.filter((a) => a.prearrival).map((a) => {
        const steps = prearrivalSteps({
          detailsConfirmedAt: a.prearrival!.detailsConfirmedAt,
          consentSignedAt: a.prearrival!.consentSignedAt,
          onMyWayAt: a.prearrival!.onMyWayAt,
          openFormLinks: openByPatient.get(a.patient.id) ?? 0,
        });
        const name = `${a.patient.firstNameEn} ${a.patient.lastNameEn}`.trim();
        const nameAr = `${a.patient.firstNameAr ?? ""} ${a.patient.lastNameAr ?? ""}`.trim();
        return { appointmentId: a.id, startsAt: a.startsAt, patientName: name, patientNameAr: nameAr || name, steps, ready: prearrivalReady(steps) };
      }),
    };
  }

  async publicView(raw: string) {
    const row = await this.link(raw);
    const apt = await this.appointment(row);
    const open = await this.openFormCount(row.tenantId, apt.patientId);
    return {
      clinicName: apt.clinic.nameEn,
      clinicNameAr: apt.clinic.nameAr,
      startsAt: apt.startsAt,
      givenName: apt.patient.firstNameEn,
      givenNameAr: apt.patient.firstNameAr,
      phoneLast4: phoneLast4(apt.patient.phone),
      expiresAt: row.expiresAt,
      steps: this.steps(row, open),
    };
  }

  async publicAct(raw: string, step: "details" | "consent" | "on_my_way", signerName?: string) {
    const row = await this.link(raw);
    if (step === "consent") {
      const name = (signerName ?? "").trim().slice(0, 80);
      if (name.length < 2) throw new BadRequestException({ code: "SIGNER_NAME_REQUIRED", message: "Type the name you are signing with" });
      await this.prisma.appointmentPrearrival.update({ where: { id: row.id }, data: { consentSignedAt: row.consentSignedAt ?? new Date(), consentSignerName: row.consentSignerName ?? name } });
      await this.audit.recordEvent({ tenantId: row.tenantId, actorId: null, clinicId: null, action: "prearrival.consent", resource: "Appointment", resourceId: row.appointmentId, metadata: {} });
    } else if (step === "details") {
      await this.prisma.appointmentPrearrival.update({ where: { id: row.id }, data: { detailsConfirmedAt: row.detailsConfirmedAt ?? new Date() } });
      await this.audit.recordEvent({ tenantId: row.tenantId, actorId: null, clinicId: null, action: "prearrival.details", resource: "Appointment", resourceId: row.appointmentId, metadata: {} });
    } else {
      await this.prisma.appointmentPrearrival.update({ where: { id: row.id }, data: { onMyWayAt: row.onMyWayAt ?? new Date() } });
      await this.audit.recordEvent({ tenantId: row.tenantId, actorId: null, clinicId: null, action: "prearrival.on_my_way", resource: "Appointment", resourceId: row.appointmentId, metadata: {} });
    }
    return this.publicView(raw);
  }

  private steps(row: Row, openFormLinks: number): PrearrivalSteps {
    return prearrivalSteps({ detailsConfirmedAt: row.detailsConfirmedAt, consentSignedAt: row.consentSignedAt, onMyWayAt: row.onMyWayAt, openFormLinks });
  }

  private async gate(tenantId: string, user?: JwtUser) {
    if (this.flags) await requireFeature(this.flags, tenantId, PREARRIVAL_FLAG);
    if (user && !(user.isTenantOwner || hasAnyRole(user, DESK_ROLES))) {
      throw new ForbiddenException({ code: "DESK_ROLE_REQUIRED", message: "Only clinic staff see pre-arrival check-in" });
    }
  }

  private async ensureToken(tenantId: string, appointmentId: string): Promise<string | null> {
    const apt = await this.prisma.appointment.findFirst({ where: { id: appointmentId, tenantId, status: { in: ["SCHEDULED", "CONFIRMED"] } }, select: { id: true, startsAt: true } });
    if (!apt) return null;
    const existing = await this.prisma.appointmentPrearrival.findUnique({ where: { appointmentId } });
    if (existing) return this.readToken(existing.tokenCiphertext, tenantId, appointmentId);
    const token = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Math.max(apt.startsAt.getTime() + 12 * 3600_000, Date.now() + 3600_000));
    try {
      await this.prisma.appointmentPrearrival.create({
        data: { tenantId, appointmentId, tokenHash: sha(token), tokenCiphertext: encryptJson({ token }, this.aad(tenantId, appointmentId)), expiresAt },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
      const again = await this.prisma.appointmentPrearrival.findUnique({ where: { appointmentId } });
      return again ? this.readToken(again.tokenCiphertext, tenantId, appointmentId) : null;
    }
    return token;
  }

  private readToken(ciphertext: string, tenantId: string, appointmentId: string): string | null {
    const parsed = decryptJson<{ token?: string }>(ciphertext, this.aad(tenantId, appointmentId));
    return parsed?.token && parsed.token.length >= 20 ? parsed.token : null;
  }

  private aad(tenantId: string, appointmentId: string) {
    return `prearrival:${tenantId}:${appointmentId}`;
  }

  private async link(raw: string): Promise<Row> {
    if (typeof raw !== "string" || raw.length < 20 || raw.length > 80) throw new NotFoundException("Link not found");
    const row = await this.prisma.appointmentPrearrival.findUnique({ where: { tokenHash: sha(raw) } });
    if (!row) throw new NotFoundException("Link not found");
    if (this.flags && !(await this.flags.isEnabled(row.tenantId, PREARRIVAL_FLAG))) throw new NotFoundException("Link not found");
    if (row.expiresAt < new Date()) throw new GoneException({ code: "LINK_EXPIRED", message: "This check-in link has expired; the clinic can check you in at the desk" });
    const apt = await this.prisma.appointment.findFirst({ where: { id: row.appointmentId, tenantId: row.tenantId }, select: { status: true } });
    if (!apt || (apt.status !== "SCHEDULED" && apt.status !== "CONFIRMED")) throw new GoneException({ code: "VISIT_CLOSED", message: "This visit is no longer booked" });
    return row;
  }

  private async appointment(row: Row) {
    return this.prisma.appointment.findFirstOrThrow({
      where: { id: row.appointmentId, tenantId: row.tenantId },
      select: { startsAt: true, patientId: true, patient: { select: { firstNameEn: true, firstNameAr: true, phone: true } }, clinic: { select: { nameEn: true, nameAr: true } } },
    });
  }

  private async openFormCount(tenantId: string, patientId: string): Promise<number> {
    if (this.flags && !(await this.flags.isEnabled(tenantId, "clinic.digital_forms"))) return 0;
    return this.prisma.clinicFormLink.count({ where: { tenantId, patientId, usedAt: null, expiresAt: { gt: new Date() } } });
  }

  private async openForms(tenantId: string, patientIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (!patientIds.length) return map;
    if (this.flags && !(await this.flags.isEnabled(tenantId, "clinic.digital_forms"))) return map;
    const rows = await this.prisma.clinicFormLink.groupBy({ by: ["patientId"], where: { tenantId, patientId: { in: patientIds }, usedAt: null, expiresAt: { gt: new Date() } }, _count: { _all: true } });
    for (const r of rows) map.set(r.patientId, r._count._all);
    return map;
  }
}
