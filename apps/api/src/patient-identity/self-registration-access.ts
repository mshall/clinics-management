import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRoleInSet, hasRole } from "../common/effective-roles";
import { PATIENT_MUTATE_ROLES, PATIENT_SELF_REGISTRATION_ROLES } from "../user-nav-tabs/nav-tab-module-roles.contract";

type NavAccess = {
  assertMutateTab(user: JwtUser, tab: string, roles: ReadonlySet<UserRole>, message: string): Promise<void>;
  effectiveTabKeysForUser(user: JwtUser): Promise<Set<string>>;
};

export const SELF_REGISTRATION_DENIED = "You are not allowed to manage patient registration";

/** Role default only (no grants read): who manages QR self-registration out of the box. Pinned by the E02 role matrix. */
export function selfRegistrationRoleDefault(user: Pick<JwtUser, "role" | "additionalRoles">): boolean {
  return hasAnyRoleInSet(user, PATIENT_SELF_REGISTRATION_ROLES);
}

/**
 * G-XP-04 = 5A. The registrars (PATIENT_MUTATE_ROLES) keep exactly the rule they had. A RECEPTIONIST (who is not also a registrar) manages
 * QR self-registration by default and an admin revokes it by either:
 *  - View Access on the patients tab (the hotfix's three levels: View never mutates; Edit and Full both may, since nothing here deletes), or
 *  - removing the patients tab from that user's tabs or from the RECEPTIONIST role's tabs for the organisation.
 */
export async function assertSelfRegistrationManager(nav: NavAccess, user: JwtUser): Promise<void> {
  if (!hasAnyRoleInSet(user, PATIENT_MUTATE_ROLES) && hasRole(user, UserRole.RECEPTIONIST)) {
    if (!(await nav.effectiveTabKeysForUser(user)).has("patients")) throw new ForbiddenException(SELF_REGISTRATION_DENIED);
  }
  await nav.assertMutateTab(user, "patients", PATIENT_SELF_REGISTRATION_ROLES, SELF_REGISTRATION_DENIED);
}
