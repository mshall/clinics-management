import type { DemoRole } from "@/lib/roles";
import { canDeleteInNavTab, type NavTabAccessMode } from "./nav-tab-access-policy";

/** Mirrors API OPERATION_DELETE_ROLES: group-wide roles only. */
export const OPERATION_DELETE_ROLES: ReadonlySet<DemoRole> = new Set<DemoRole>(["group_admin", "group_supervisor"]);

/** Delete button: a delete role (primary or additional) and Full Access on the Operations tab. */
export function canDeleteOperation(
  role: DemoRole | undefined,
  navTabKeys?: string[] | null,
  navTabAccessModes?: Record<string, NavTabAccessMode> | null,
  additionalRoles?: DemoRole[] | null,
): boolean {
  const hasRole =
    (role != null && OPERATION_DELETE_ROLES.has(role)) ||
    Boolean(additionalRoles?.some((r) => OPERATION_DELETE_ROLES.has(r)));
  if (!hasRole) return false;
  return canDeleteInNavTab("operations", role ?? (additionalRoles?.find((r) => OPERATION_DELETE_ROLES.has(r))), navTabKeys, navTabAccessModes);
}
