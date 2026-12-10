import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Gender, PatientAcquisitionChannel, Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { fetchPatientListClinicScopeIds } from "../common/clinic-scope";
import { Patient360Service } from "../patients/patient-360.service";
import { PrismaService } from "../prisma/prisma.service";
import type { EmergencyRegisterDto } from "./emergency.dto";
import { registrationProvenance } from "../patient-identity/registration-provenance.contract";

const MRN_RE = /^MRN-(\d+)$/;

@Injectable()
export class EmergencyService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly patient360: Patient360Service) {}

  private async nextMrn(tx: Prisma.TransactionClient, tenantId: string): Promise<string> {
    const rows = await tx.patient.findMany({ where: { tenantId, mrn: { startsWith: "MRN-" } }, select: { mrn: true } });
    let n = 10000;
    for (const r of rows) { const m = MRN_RE.exec(r.mrn); if (m) n = Math.max(n, Number.parseInt(m[1]!, 10)); }
    return `MRN-${String(n + 1).padStart(5, "0")}`;
  }

  /**
   * Emergency / unidentified registration: sex and an age estimate, or nothing at all. The chart is marked isEmergency and profileComplete=false, carries a placeholder name
   * and NO phone or national id (so it can never collide with a real person), and never blocks check-in, an encounter or completing a visit. Staff reconcile it later.
   */
  async register(tenantId: string, user: JwtUser, body: EmergencyRegisterDto) {
    if (body.homeBranchId) {
      const scope = await fetchPatientListClinicScopeIds(this.prisma, tenantId, user);
      const ok = await this.prisma.clinic.findFirst({ where: { id: body.homeBranchId, tenantId }, select: { id: true } });
      if (!ok) throw new BadRequestException("Invalid homeBranchId");
      if (scope !== null && !scope.includes(body.homeBranchId)) throw new ForbiddenException("homeBranchId is outside clinics you manage");
    }
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const row = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`patient-mrn:${tenantId}`}))`;
          const mrn = await this.nextMrn(tx, tenantId);
          return tx.patient.create({
            data: { ...registrationProvenance("EMERGENCY"),
              tenantId, mrn, firstNameEn: "Emergency", lastNameEn: `Unknown ${mrn.replace("MRN-", "")}`, firstNameAr: "طوارئ", lastNameAr: `مجهول ${mrn.replace("MRN-", "")}`,
              gender: body.gender ?? Gender.UNKNOWN, phone: "", approxAgeYears: body.approxAgeYears ?? null, homeBranchId: body.homeBranchId ?? null,
              acquisitionChannel: PatientAcquisitionChannel.OTHER, acquisitionOtherDetail: "Emergency registration",
              profileComplete: false, isEmergency: true,
            },
            select: { id: true, mrn: true, gender: true, approxAgeYears: true, homeBranchId: true, createdAt: true },
          });
        });
        await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: row.homeBranchId, action: "PATIENT_EMERGENCY_REGISTERED", resource: "Patient", resourceId: row.id, metadata: { hasSex: !!body.gender && body.gender !== Gender.UNKNOWN, hasAge: body.approxAgeYears !== undefined } });
        return { id: row.id, mrn: row.mrn, isEmergency: true as const, profileComplete: false as const, gender: row.gender, approxAgeYears: row.approxAgeYears, homeBranchId: row.homeBranchId, createdAt: row.createdAt };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
        throw e;
      }
    }
    throw new BadRequestException("Could not allocate MRN");
  }

  /** Emergency charts waiting to be matched with a full record (branch scoped like the patients list). Oldest first. */
  async reconciliation(tenantId: string, user: JwtUser) {
    const scope = await fetchPatientListClinicScopeIds(this.prisma, tenantId, user);
    if (scope !== null && scope.length === 0) return { items: [], total: 0 };
    const where: Prisma.PatientWhereInput = { tenantId, deletedAt: null, isEmergency: true, profileComplete: false, ...(scope ? { OR: [{ homeBranchId: { in: scope } }, { encounters: { some: { clinicId: { in: scope } } } }] } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.patient.findMany({ where, orderBy: { createdAt: "asc" }, take: 100, select: { id: true, mrn: true, gender: true, approxAgeYears: true, homeBranchId: true, createdAt: true, _count: { select: { encounters: true, appointments: true } } } }),
      this.prisma.patient.count({ where }),
    ]);
    return { total, items: rows.map((r) => ({ id: r.id, mrn: r.mrn, gender: r.gender, approxAgeYears: r.approxAgeYears, homeBranchId: r.homeBranchId, createdAt: r.createdAt, encounters: r._count.encounters, appointments: r._count.appointments })) };
  }

  /** Explicit staff action: merge this emergency chart INTO the full record they picked (existing merge: fills empty fields, moves visits and documents). Never automatic. */
  async link(tenantId: string, user: JwtUser, emergencyId: string, targetPatientId: string) {
    if (emergencyId === targetPatientId) throw new BadRequestException("Pick a different record");
    const em = await this.prisma.patient.findFirst({ where: { id: emergencyId, tenantId, deletedAt: null, isEmergency: true }, select: { id: true, homeBranchId: true } });
    if (!em) throw new NotFoundException({ code: "EMERGENCY_PATIENT_NOT_FOUND", message: "Emergency registration not found" });
    const target = await this.prisma.patient.findFirst({ where: { id: targetPatientId, tenantId, deletedAt: null }, select: { id: true, isEmergency: true } });
    if (!target) throw new NotFoundException("Patient not found");
    if (target.isEmergency) throw new BadRequestException({ code: "TARGET_IS_EMERGENCY", message: "Choose a full record, not another emergency registration" });
    const r = await this.patient360.mergePatients(tenantId, user, targetPatientId, emergencyId);
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: em.homeBranchId, action: "PATIENT_EMERGENCY_RECONCILED", resource: "Patient", resourceId: targetPatientId, metadata: { emergencyPatientId: emergencyId, targetPatientId } });
    return { ok: true as const, emergencyPatientId: emergencyId, patientId: targetPatientId, merge: r };
  }
}
