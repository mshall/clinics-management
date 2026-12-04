import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRole } from "../common/effective-roles";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Wave 2 world-class Nurse rows: one place for the edition scope and the agency-manager rule.
 *  - Flagged rows (nurse.assessments, nurse.wound_care, ...) use requireFeature: their flags carry orgScope NURSE, so a general clinic gets 403 FEATURE_DISABLED.
 *  - Safety and record-integrity rows have NO flag (ADR-025: incident register N05, amendments N06); they are still Nurse-edition features, so a general clinic
 *    gets 403 NURSE_EDITION_REQUIRED and sees no change.
 */
export async function assertNurseEdition(prisma: PrismaService, tenantId: string, what: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
  if (!t || t.edition !== "NURSE") throw new ForbiddenException({ code: "NURSE_EDITION_REQUIRED", message: `${what} is part of the Nurse edition` });
}

export const AGENCY_MANAGER_ROLES: readonly UserRole[] = [UserRole.CLINIC_ADMIN, UserRole.GROUP_ADMIN, UserRole.BRANCH_MANAGER];
export const isAgencyManager = (u: JwtUser) => Boolean(u.isTenantOwner) || hasAnyRole(u, AGENCY_MANAGER_ROLES);

export function assertAgencyManager(u: JwtUser, what: string) {
  if (!isAgencyManager(u)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: `Only the practice owner or a manager can ${what}` });
}

/** Clinical staff who document care (nurses, physicians, assistants, owners and managers). Receptionists and finance never write clinical records. */
export function assertClinicalWriter(u: JwtUser) {
  if (isAgencyManager(u) || hasAnyRole(u, [UserRole.NURSE, UserRole.PHYSICIAN, UserRole.CLINIC_ASSISTANT])) return;
  throw new ForbiddenException({ code: "CLINICAL_ROLE_REQUIRED", message: "Only clinical staff can write clinical records" });
}

export const trimText = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");
