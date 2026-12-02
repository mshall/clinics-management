import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRoleInSet } from "../common/effective-roles";

/**
 * Organization roles that may delete an operation record. Group-wide roles only: the record carries
 * money (down payment, installments, posted revenue), so clinic-level and front-desk roles cancel instead.
 * Clinic scope still applies (see OperationsService.assertOperationAccess) and the user's access level
 * on the Operations tab must be Full Access.
 */
export const OPERATION_DELETE_ROLES: ReadonlySet<UserRole> = new Set([
  UserRole.GROUP_ADMIN,
  UserRole.GROUP_SUPERVISOR,
]);

export function canDeleteOperation(user: JwtUser): boolean {
  return hasAnyRoleInSet(user, OPERATION_DELETE_ROLES);
}

export function assertCanDeleteOperation(user: JwtUser): void {
  if (!canDeleteOperation(user)) {
    throw new ForbiddenException("Only group administrators and group supervisors can delete operations");
  }
}
