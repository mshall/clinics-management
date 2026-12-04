import { BadRequestException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { decryptJson, encryptJson } from "../common/pii-crypto";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import {
  assertValidity,
  membershipStatus,
  parseAddress,
  parseChoice,
  parseDate,
  parseEmergencyContact,
  parseMemberNumber,
  PatientProfileError,
  PREFERRED_CHANNELS,
  PREFERRED_LANGUAGES,
  type EmergencyContact,
  type PatientAddress,
} from "./patient-profile";
import { PatientsService } from "./patients.service";

export const PATIENT_PROFILE_FLAG = "clinic.patient_profile_v2";
const ADDRESS_AAD = (tenantId: string) => `${tenantId}:patient-address`;
const CONTACT_AAD = (tenantId: string) => `${tenantId}:patient-emergency-contact`;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const asDate = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);

export type DetailsInput = { address?: unknown; emergencyContact?: unknown; preferredLanguage?: unknown; preferredChannel?: unknown };
export type MembershipInput = { payerCompanyId?: string; planRef?: string | null; memberNumber?: string; validFrom?: string | null; validUntil?: string | null; isPrimary?: boolean };

/**
 * CM04 (founder-approved, flag clinic.patient_profile_v2, launch-locked OFF): optional address, emergency contact, preferred language and channel, and
 * insurance memberships. Separate tables, so the patient record and every existing screen are unchanged while the flag is OFF. Viewing follows the patient
 * read rules (PatientsService.getById); editing follows the patient edit rules. The address and contact are encrypted at rest; audit rows hold field names only.
 */
@Injectable()
export class PatientProfileService {
  constructor(private readonly prisma: PrismaService, private readonly patients: PatientsService, private readonly audit: AuditService, @Optional() private readonly flags?: FeatureFlagsService) {}

  private async gate(tenantId: string, user: JwtUser, patientId: string, write: boolean) {
    if (this.flags) await requireFeature(this.flags, tenantId, PATIENT_PROFILE_FLAG);
    if (write) await this.patients.assertCanManagePatient(user);
    await this.patients.getById(tenantId, patientId, user); // existence, tenant and branch scope as today
  }

  private wrap<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (e instanceof PatientProfileError) throw new BadRequestException({ code: e.code, message: e.message });
      throw e;
    }
  }

  async get(tenantId: string, user: JwtUser, patientId: string) {
    await this.gate(tenantId, user, patientId, false);
    return this.read(tenantId, patientId);
  }

  private async read(tenantId: string, patientId: string) {
    const [d, ms, payers] = await Promise.all([
      this.prisma.patientProfileDetails.findUnique({ where: { patientId } }),
      this.prisma.patientInsuranceMembership.findMany({ where: { tenantId, patientId }, include: { payerCompany: { select: { nameEn: true, nameAr: true } } }, orderBy: [{ active: "desc" }, { isPrimary: "desc" }, { createdAt: "asc" }] }),
      this.prisma.payerCompany.findMany({ where: { tenantId, active: true }, select: { id: true, nameEn: true, nameAr: true }, orderBy: { nameEn: "asc" } }),
    ]);
    const today = DateTime.utc().toISODate()!;
    return {
      patientId,
      address: decryptJson<PatientAddress>(d?.addressCiphertext, ADDRESS_AAD(tenantId)),
      emergencyContact: decryptJson<EmergencyContact>(d?.emergencyContactCiphertext, CONTACT_AAD(tenantId)),
      preferredLanguage: d?.preferredLanguage ?? null,
      preferredChannel: d?.preferredChannel ?? null,
      memberships: ms.map((m) => {
        const row = { id: m.id, payerCompanyId: m.payerCompanyId, payerNameEn: m.payerCompany.nameEn, payerNameAr: m.payerCompany.nameAr, planRef: m.planRef, memberNumber: m.memberNumber, validFrom: day(m.validFrom), validUntil: day(m.validUntil), isPrimary: m.isPrimary, active: m.active };
        return { ...row, status: membershipStatus(row, today) };
      }),
      /** the organisation's active insurance companies, for the add-membership picker */
      payers,
    };
  }

  /** A field that is left out stays as it is; null (or an empty value) clears it. */
  async updateDetails(tenantId: string, user: JwtUser, patientId: string, input: DetailsInput) {
    await this.gate(tenantId, user, patientId, true);
    const data = this.wrap(() => {
      const out: Record<string, string | null> = {};
      if ("address" in input) { const a = parseAddress(input.address); out.addressCiphertext = a ? encryptJson(a, ADDRESS_AAD(tenantId)) : null; }
      if ("emergencyContact" in input) { const c = parseEmergencyContact(input.emergencyContact); out.emergencyContactCiphertext = c ? encryptJson(c, CONTACT_AAD(tenantId)) : null; }
      if ("preferredLanguage" in input) out.preferredLanguage = parseChoice(input.preferredLanguage, PREFERRED_LANGUAGES, "preferredLanguage");
      if ("preferredChannel" in input) out.preferredChannel = parseChoice(input.preferredChannel, PREFERRED_CHANNELS, "preferredChannel");
      return out;
    });
    const fields = Object.keys(data).map((k) => k.replace("Ciphertext", ""));
    if (fields.length) {
      await this.prisma.patientProfileDetails.upsert({ where: { patientId }, create: { tenantId, patientId, ...data, updatedById: user.userId }, update: { ...data, updatedById: user.userId } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, action: "patient.profile_details.update", resource: "Patient", resourceId: patientId, clinicId: null, metadata: { fields } });
    }
    return this.read(tenantId, patientId);
  }

  private async payer(tenantId: string, payerCompanyId: unknown) {
    if (typeof payerCompanyId !== "string" || !payerCompanyId) throw new BadRequestException({ code: "PAYER_REQUIRED", message: "Choose the insurance company" });
    const p = await this.prisma.payerCompany.findFirst({ where: { id: payerCompanyId, tenantId, active: true }, select: { id: true } });
    if (!p) throw new BadRequestException({ code: "PAYER_NOT_FOUND", message: "Insurance company not found or inactive" });
    return p.id;
  }

  async addMembership(tenantId: string, user: JwtUser, patientId: string, input: MembershipInput) {
    await this.gate(tenantId, user, patientId, true);
    const payerCompanyId = await this.payer(tenantId, input.payerCompanyId);
    const v = this.wrap(() => {
      const validFrom = parseDate(input.validFrom, "validFrom"), validUntil = parseDate(input.validUntil, "validUntil");
      assertValidity(validFrom, validUntil);
      const planRef = input.planRef == null || input.planRef === "" ? null : String(input.planRef).trim().slice(0, 64) || null;
      return { memberNumber: parseMemberNumber(input.memberNumber), validFrom, validUntil, planRef };
    });
    const created = await this.prisma.$transaction(async (tx) => {
      const hasPrimary = await tx.patientInsuranceMembership.count({ where: { tenantId, patientId, active: true, isPrimary: true } });
      const isPrimary = input.isPrimary === true || hasPrimary === 0; // the first card is the primary one
      if (isPrimary && hasPrimary) await tx.patientInsuranceMembership.updateMany({ where: { tenantId, patientId, isPrimary: true }, data: { isPrimary: false } });
      return tx.patientInsuranceMembership.create({ data: { tenantId, patientId, payerCompanyId, planRef: v.planRef, memberNumber: v.memberNumber, validFrom: asDate(v.validFrom), validUntil: asDate(v.validUntil), isPrimary, createdById: user.userId } });
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, action: "patient.insurance_membership.add", resource: "Patient", resourceId: patientId, clinicId: null, metadata: { membershipId: created.id, payerCompanyId, isPrimary: created.isPrimary } });
    return this.read(tenantId, patientId);
  }

  private async membership(tenantId: string, patientId: string, id: string) {
    const m = await this.prisma.patientInsuranceMembership.findFirst({ where: { id, tenantId, patientId } });
    if (!m) throw new NotFoundException("Membership not found");
    return m;
  }

  async updateMembership(tenantId: string, user: JwtUser, patientId: string, id: string, input: MembershipInput) {
    await this.gate(tenantId, user, patientId, true);
    const m = await this.membership(tenantId, patientId, id);
    if (!m.active) throw new BadRequestException({ code: "MEMBERSHIP_ENDED", message: "An ended membership cannot be changed; add a new one" });
    const data = this.wrap(() => {
      const out: Record<string, unknown> = {};
      if ("memberNumber" in input) out.memberNumber = parseMemberNumber(input.memberNumber);
      if ("planRef" in input) out.planRef = input.planRef == null || input.planRef === "" ? null : String(input.planRef).trim().slice(0, 64) || null;
      const validFrom = "validFrom" in input ? parseDate(input.validFrom, "validFrom") : day(m.validFrom);
      const validUntil = "validUntil" in input ? parseDate(input.validUntil, "validUntil") : day(m.validUntil);
      assertValidity(validFrom, validUntil);
      if ("validFrom" in input) out.validFrom = asDate(validFrom);
      if ("validUntil" in input) out.validUntil = asDate(validUntil);
      return out;
    });
    await this.prisma.$transaction(async (tx) => {
      if (input.isPrimary === true && !m.isPrimary) await tx.patientInsuranceMembership.updateMany({ where: { tenantId, patientId, isPrimary: true }, data: { isPrimary: false } });
      await tx.patientInsuranceMembership.update({ where: { id }, data: { ...data, ...(input.isPrimary === true ? { isPrimary: true } : {}) } });
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, action: "patient.insurance_membership.update", resource: "Patient", resourceId: patientId, clinicId: null, metadata: { membershipId: id, fields: [...Object.keys(data), ...(input.isPrimary === true ? ["isPrimary"] : [])] } });
    return this.read(tenantId, patientId);
  }

  /** Ends a membership (kept as history, never deleted). */
  async endMembership(tenantId: string, user: JwtUser, patientId: string, id: string) {
    await this.gate(tenantId, user, patientId, true);
    const m = await this.membership(tenantId, patientId, id);
    if (m.active) {
      await this.prisma.patientInsuranceMembership.update({ where: { id }, data: { active: false, isPrimary: false } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, action: "patient.insurance_membership.end", resource: "Patient", resourceId: patientId, clinicId: null, metadata: { membershipId: id } });
    }
    return this.read(tenantId, patientId);
  }
}
