import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { fetchPatientListClinicScopeIds } from "../common/clinic-scope";
import { hasAnyRoleInSet } from "../common/effective-roles";
import { PrismaService } from "../prisma/prisma.service";
import { toBundle } from "./fhir-r4.mapper";

/**
 * E12: read-only FHIR R4 export of one patient. OFF unless FHIR_EXPORT_ENABLED=true (endpoint answers 404). Reads only; every export is audited.
 * Same patient visibility as the patient registry (`fetchPatientListClinicScopeIds`, as in PatientsService.getById), clinical and administrative roles only.
 */
export const fhirExportEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.FHIR_EXPORT_ENABLED === "true";
const ROLES: ReadonlySet<UserRole> = new Set([UserRole.GROUP_ADMIN, UserRole.CLINIC_ADMIN, UserRole.BRANCH_MANAGER, UserRole.PHYSICIAN]);

@Injectable()
export class FhirExportService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async patientBundle(user: JwtUser, patientId: string) {
    const tenantId = user.tenantId;
    if (!tenantId) throw new ForbiddenException("Organisation context required");
    if (!hasAnyRoleInSet(user, ROLES)) throw new ForbiddenException("Not allowed to export clinical records");
    const patient = await this.prisma.patient.findFirst({ where: { id: patientId, tenantId, deletedAt: null } });
    if (!patient) throw new NotFoundException("Patient not found");
    const scopeIds = await fetchPatientListClinicScopeIds(this.prisma, tenantId, user);
    if (scopeIds !== null) {
      const homeOk = !!patient.homeBranchId && scopeIds.includes(patient.homeBranchId);
      const visitOk = homeOk || (scopeIds.length > 0 && !!(await this.prisma.encounter.findFirst({ where: { tenantId, patientId, clinicId: { in: scopeIds } }, select: { id: true } })));
      if (!visitOk) throw new NotFoundException("Patient not found");
    }
    const encounters = await this.prisma.encounter.findMany({ where: { tenantId, patientId, status: { in: ["FINALIZED", "AMENDED"] } }, orderBy: { createdAt: "asc" }, take: 1000 });
    const ids = encounters.map((e) => e.id);
    const [allergies, diagnoses, medications] = await Promise.all([
      this.prisma.patientAllergy.findMany({ where: { tenantId, patientId } }),
      this.prisma.diagnosis.findMany({ where: { tenantId, encounterId: { in: ids } } }),
      this.prisma.encounterMedication.findMany({ where: { tenantId, encounterId: { in: ids } } }),
    ]);
    const bundle = toBundle({ patient, allergies, encounters, diagnoses, medications });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "FHIR_EXPORT", resource: "Patient", resourceId: patientId, metadata: { resources: bundle.total } });
    return bundle;
  }
}
