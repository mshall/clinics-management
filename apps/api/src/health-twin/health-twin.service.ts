import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { OperationStatus, PatientActiveProblemStatus, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { fetchPatientListClinicScopeIds } from "../common/clinic-scope";
import { hasAnyRole } from "../common/effective-roles";
import { CONSENT_PURPOSE_DATA } from "../compliance/consent-policy.constants";
import { ConsentPolicyService } from "../compliance/consent-policy.service";
import { EntitlementsService } from "../entitlements/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import type { ConfirmAnatomyDto, ConfirmableSourceType } from "./health-twin.dto";

/** Who may read the record overlay, and who may state where a record is. Administrators get no clinical overlay by default. */
export const TWIN_READ_ROLES: UserRole[] = [UserRole.PHYSICIAN, UserRole.NURSE];
export const TWIN_CONFIRM_ROLES: UserRole[] = [UserRole.PHYSICIAN];

export interface TwinAnatomyRef {
  anatomyId?: string;
  /** A code carried by the source record itself, e.g. FDI tooth number. */
  system?: string;
  code?: string;
  confirmedBy: "source-code" | "clinician";
}

export interface TwinMark {
  /** Set for clinician confirmations only: the handle used to withdraw it. */
  confirmationId?: string;
  recordType: string;
  recordId: string;
  sourceSystem: string;
  effectiveAt: string;
  recordedAt: string;
  title: string;
  titleAr?: string;
  status: "attention" | "historical" | "not_assessed";
  anatomy: TwinAnatomyRef[];
}

type SourceRecord = Pick<TwinMark, "title" | "titleAr" | "status" | "effectiveAt" | "recordedAt">;

@Injectable()
export class HealthTwinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly consent: ConsentPolicyService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** Role, tenant, clinic scope and the patient's data-processing consent. Every path goes through here. */
  private async authorize(tenantId: string, user: JwtUser, patientId: string, roles: UserRole[]): Promise<void> {
    if (!hasAnyRole(user, roles)) throw new ForbiddenException("Your role cannot use patient records on the anatomy view");
    const patient = await this.prisma.patient.findFirst({
      where: { id: patientId, tenantId, deletedAt: null },
      select: { homeBranchId: true },
    });
    if (!patient) throw new NotFoundException("Patient not found");
    const scopeIds = await fetchPatientListClinicScopeIds(this.prisma, tenantId, user);
    if (scopeIds !== null && !(patient.homeBranchId && scopeIds.includes(patient.homeBranchId))) {
      const visit = scopeIds.length
        ? await this.prisma.encounter.findFirst({ where: { tenantId, patientId, clinicId: { in: scopeIds } }, select: { id: true } })
        : null;
      if (!visit) throw new NotFoundException("Patient not found");
    }
    await this.consent.require(tenantId, patientId, CONSENT_PURPOSE_DATA);
  }

  /** The source records of this patient, by type and id. A record that is missing here is never shown on the body. */
  private async sources(tenantId: string, patientId: string, refs: { type: ConfirmableSourceType; id: string }[]) {
    const ids = (type: ConfirmableSourceType) => refs.filter((r) => r.type === type).map((r) => r.id);
    const [problems, operations] = await Promise.all([
      this.prisma.patientActiveProblem.findMany({ where: { tenantId, patientId, id: { in: ids("active-problem") } } }),
      this.prisma.operation.findMany({ where: { tenantId, patientId, id: { in: ids("operation") } } }),
    ]);
    const out = new Map<string, SourceRecord>();
    for (const p of problems)
      out.set(`active-problem:${p.id}`, {
        title: p.labelEn,
        ...(p.labelAr ? { titleAr: p.labelAr } : {}),
        status: p.status === PatientActiveProblemStatus.ACTIVE ? "attention" : "historical",
        effectiveAt: (p.onsetDate ?? p.createdAt).toISOString(),
        recordedAt: p.createdAt.toISOString(),
      });
    for (const o of operations) {
      if (o.status === OperationStatus.CANCELLED) continue;
      out.set(`operation:${o.id}`, {
        title: "Operation",
        titleAr: "عملية",
        status: o.status === OperationStatus.COMPLETED ? "historical" : "not_assessed",
        effectiveAt: o.operationDate.toISOString(),
        recordedAt: o.createdAt.toISOString(),
      });
    }
    return out;
  }

  private async dentalMarks(tenantId: string, patientId: string): Promise<TwinMark[]> {
    if (!(await this.entitlements.isEntitled(tenantId, "pack_dental"))) return [];
    // HEALTHY is also the column default, so it is not a documented finding and is never reported as "normal".
    const teeth = await this.prisma.dentalChartTooth.findMany({
      where: { tenantId, patientId, status: { not: "HEALTHY" } },
      orderBy: { toothFdi: "asc" },
    });
    return teeth.map((t) => ({
      recordType: "dental-chart-tooth",
      recordId: t.id,
      sourceSystem: "Kiorly Clinic",
      effectiveAt: t.updatedAt.toISOString(),
      recordedAt: t.updatedAt.toISOString(),
      title: `Tooth ${t.toothFdi}: ${t.status}`,
      titleAr: `السن ${t.toothFdi}: ${t.status}`,
      status: "not_assessed",
      anatomy: [{ system: "FDI", code: String(t.toothFdi), confirmedBy: "source-code" }],
    }));
  }

  async marks(tenantId: string, user: JwtUser, patientId: string) {
    await this.authorize(tenantId, user, patientId, TWIN_READ_ROLES);
    const confirmations = await this.prisma.healthTwinAnatomyConfirmation.findMany({
      where: { tenantId, patientId, withdrawnAt: null },
      orderBy: { confirmedAt: "asc" },
    });
    const sources = await this.sources(
      tenantId,
      patientId,
      confirmations.map((c) => ({ type: c.sourceRecordType as ConfirmableSourceType, id: c.sourceRecordId })),
    );
    const confirmed: TwinMark[] = confirmations.flatMap((c) => {
      const source = sources.get(`${c.sourceRecordType}:${c.sourceRecordId}`);
      if (!source) return [];
      return [
        {
          ...source,
          confirmationId: c.id,
          recordType: c.sourceRecordType,
          recordId: c.sourceRecordId,
          sourceSystem: "Kiorly Clinic",
          anatomy: [{ anatomyId: c.anatomyId, confirmedBy: "clinician" as const }],
        },
      ];
    });
    const marks = [...confirmed, ...(await this.dentalMarks(tenantId, patientId))];
    await this.log(tenantId, user, patientId, "HEALTH_TWIN_MARKS_VIEWED", { count: marks.length });
    return {
      tenantId,
      patientId,
      asOf: new Date().toISOString(),
      canConfirm: hasAnyRole(user, TWIN_CONFIRM_ROLES),
      marks,
    };
  }

  async confirm(tenantId: string, user: JwtUser, patientId: string, body: ConfirmAnatomyDto) {
    await this.authorize(tenantId, user, patientId, TWIN_CONFIRM_ROLES);
    const sources = await this.sources(tenantId, patientId, [{ type: body.sourceRecordType, id: body.sourceRecordId }]);
    if (!sources.size) throw new BadRequestException("That record does not belong to this patient");
    const key = {
      tenantId,
      patientId,
      sourceRecordType: body.sourceRecordType,
      sourceRecordId: body.sourceRecordId,
      anatomyId: body.anatomyId,
      withdrawnAt: null,
    };
    const existing = await this.prisma.healthTwinAnatomyConfirmation.findFirst({ where: key, select: { id: true } });
    if (existing) return { id: existing.id };
    const row = await this.prisma.healthTwinAnatomyConfirmation.create({ data: { ...key, confirmedById: user.userId }, select: { id: true } });
    await this.log(tenantId, user, patientId, "HEALTH_TWIN_LOCATION_CONFIRMED", {
      confirmationId: row.id,
      sourceRecordType: body.sourceRecordType,
      sourceRecordId: body.sourceRecordId,
    });
    return row;
  }

  async withdraw(tenantId: string, user: JwtUser, patientId: string, confirmationId: string) {
    await this.authorize(tenantId, user, patientId, TWIN_CONFIRM_ROLES);
    const changed = await this.prisma.healthTwinAnatomyConfirmation.updateMany({
      where: { id: confirmationId, tenantId, patientId, withdrawnAt: null },
      data: { withdrawnAt: new Date(), withdrawnById: user.userId },
    });
    if (!changed.count) throw new NotFoundException("Confirmation not found");
    await this.log(tenantId, user, patientId, "HEALTH_TWIN_LOCATION_WITHDRAWN", { confirmationId });
    return { id: confirmationId };
  }

  private log(tenantId: string, user: JwtUser, patientId: string, action: string, metadata: Record<string, unknown>) {
    return this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action, resource: "Patient", resourceId: patientId, metadata });
  }
}
