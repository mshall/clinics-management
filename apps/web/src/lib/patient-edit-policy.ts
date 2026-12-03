import { canMutatePatients, type NavTabAccessMode } from "./nav-tab-access-policy";
import { mapApiRole, type DemoRole } from "./roles";

/** Roles that may edit or delete patients from the registry (list + profile). */
const PATIENT_MANAGE_ROLES: ReadonlySet<DemoRole> = new Set([
  "group_admin",
  "group_supervisor",
  "clinic_admin",
  "clinic_assistant",
  "branch_manager",
  "call_center",
]);

export function resolvePatientManageRole(role: string | DemoRole | undefined | null): DemoRole | undefined {
  if (!role) return undefined;
  const raw = String(role).trim();
  if (PATIENT_MANAGE_ROLES.has(raw as DemoRole)) return raw as DemoRole;
  const mapped = mapApiRole(raw);
  return PATIENT_MANAGE_ROLES.has(mapped) ? mapped : undefined;
}

export function canEditPatientDetails(
  role: string | DemoRole | undefined | null,
  navTabKeys?: string[] | null,
  navTabAccessModes?: Record<string, NavTabAccessMode> | null,
): boolean {
  const mapped = role ? mapApiRole(String(role)) : undefined;
  return canMutatePatients(mapped, navTabKeys, navTabAccessModes);
}

export function canDeletePatient(
  role: string | DemoRole | undefined | null,
  navTabKeys?: string[] | null,
  navTabAccessModes?: Record<string, NavTabAccessMode> | null,
): boolean {
  return canEditPatientDetails(role, navTabKeys, navTabAccessModes);
}

export function canManagePatientsInList(
  role: string | DemoRole | undefined | null,
  navTabKeys?: string[] | null,
  navTabAccessModes?: Record<string, NavTabAccessMode> | null,
): boolean {
  return canEditPatientDetails(role, navTabKeys, navTabAccessModes);
}

/**
 * G-XP-04 = 5A (same rule as the API's assertSelfRegistrationManager): QR self-registration, the reception inbox and the Health Passport scan
 * are for the patient registrars AND the receptionist by default. A receptionist loses them with View Access on the patients tab, or when the
 * patients tab is removed from that user (navTabKeys) or from the receptionist role for the organisation (roleNavTabKeys).
 */
export function canSelfRegisterPatients(
  role: string | DemoRole | undefined | null,
  navTabKeys?: string[] | null,
  navTabAccessModes?: Record<string, NavTabAccessMode> | null,
  roleNavTabKeys?: string[] | null,
): boolean {
  if (canEditPatientDetails(role, navTabKeys, navTabAccessModes)) return true;
  if (!role || mapApiRole(String(role)) !== "receptionist") return false;
  if (navTabAccessModes?.patients === "read") return false;
  const tabs = navTabKeys?.length ? navTabKeys : roleNavTabKeys?.length ? roleNavTabKeys : null;
  return tabs === null || tabs.includes("patients");
}
