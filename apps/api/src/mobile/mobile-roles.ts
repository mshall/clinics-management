import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { effectiveRoles, hasAnyRole } from "../common/effective-roles";
import { isHomeVisitManager } from "../home-visits/home-visit-config.service";

const R = UserRole;
export const MANAGER_ROLES = [R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.BRANCH_MANAGER, R.CLINIC_ADMIN] as const;
export const CLINICIAN_ROLES = [R.PHYSICIAN, R.NURSE] as const;
export const SIGNING_ROLES = [R.PHYSICIAN, R.GROUP_ADMIN, R.GROUP_SUPERVISOR] as const;
export const VITALS_ROLES = [R.PHYSICIAN, R.NURSE, R.CLINIC_ASSISTANT, R.BRANCH_MANAGER, R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.CLINIC_ADMIN] as const;
export const REVENUE_ROLES = [R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.BRANCH_MANAGER, R.FINANCE_OFFICER, R.CLINIC_ADMIN] as const;
export const GROWTH_ROLES = [R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.BRANCH_MANAGER, R.CLINIC_ADMIN, R.CLINIC_ASSISTANT, R.PHYSICIAN] as const;
export const ALERT_ROLES = [R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.BRANCH_MANAGER, R.CLINIC_ADMIN, R.PHYSICIAN, R.NURSE] as const;

/** Nurse-edition agency dispatchers (front-desk roles): coordinate nurses, see home-visit safety alerts, no clinical-record or prescription access. */
export const DISPATCHER_ROLES = [R.RECEPTIONIST, R.CALL_CENTER] as const;

export const isOwner = (u: JwtUser) => Boolean(u.isTenantOwner);
export const can = (u: JwtUser, roles: readonly UserRole[]) => isOwner(u) || hasAnyRole(u, roles);
export { isHomeVisitManager, effectiveRoles };

interface ModuleDef { key: string; allow: readonly UserRole[]; screens: string[]; nurseEdition?: boolean }
export const MODULES: ModuleDef[] = [
  { key: "clinic.schedule", allow: [R.PHYSICIAN, R.NURSE, R.RECEPTIONIST, R.CALL_CENTER, R.CLINIC_ASSISTANT, R.BRANCH_MANAGER, R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.CLINIC_ADMIN, R.FINANCE_OFFICER], screens: ["today", "queue", "detail"] },
  { key: "clinic.patients", allow: [R.PHYSICIAN, R.NURSE, R.RECEPTIONIST, R.CALL_CENTER, R.CLINIC_ASSISTANT, R.BRANCH_MANAGER, R.GROUP_ADMIN, R.GROUP_SUPERVISOR, R.CLINIC_ADMIN], screens: ["search", "summary"] },
  { key: "clinic.visits", allow: [R.PHYSICIAN, R.GROUP_ADMIN, R.GROUP_SUPERVISOR], screens: ["start", "notes"] },
  { key: "clinic.prescriptions", allow: [R.PHYSICIAN, R.GROUP_ADMIN, R.GROUP_SUPERVISOR], screens: ["review", "sign"] },
  { key: "clinic.labs", allow: [R.PHYSICIAN, R.GROUP_ADMIN, R.GROUP_SUPERVISOR], screens: ["results", "approve"] },
  { key: "clinic.vitals", allow: VITALS_ROLES, screens: ["entry", "trend"] },
  { key: "clinic.homevisits", allow: [R.NURSE, R.PHYSICIAN], screens: ["round", "checkin", "safety", "sample"], nurseEdition: true },
  { key: "clinic.revenue", allow: REVENUE_ROLES, screens: ["snapshot"] },
  /** GRW-P1-L Growth tab: owner/admin/manager, supervisor (view), marketing assistant, and doctors (their own link only). Plan: same `mobile_staff_app` gate as every other tile. */
  { key: "clinic.growth", allow: GROWTH_ROLES, screens: ["share", "links", "performance"] },
];

/** Professions that never sign prescriptions or approve results (scope of practice, ADR-029): nurses and assistants. */
export const NON_PRESCRIBING_PROFESSIONS = ["NURSE", "ASSISTANT"];

/**
 * Nurses (role NURSE, or the nurse edition's PHYSICIAN-role accounts with profession NURSE) get NO "Lab results" tile/endpoint on mobile.
 * The tile is the physician's result-review queue (finished diagnostic values to read and approve); a nurse in the field needs rounds, vitals,
 * the patient summary, home-visit safety and sample COLLECTION (clinic.homevisits "sample" screen, unchanged). Web is unchanged: nurses still see
 * the orders of a patient they are charting via GET /clinical/orders (scoped to the encounter), which is a chart view, not a review queue.
 */
export const LAB_REVIEW_BLOCKED_PROFESSIONS = ["NURSE", "ASSISTANT"];

export function modulesFor(u: JwtUser, edition: string, profession?: string | null) {
  const roles = effectiveRoles(u);
  return MODULES.map((m) => {
    const byRole = u.isTenantOwner || roles.some((r) => m.allow.includes(r));
    const byEdition = Boolean(m.nurseEdition) && edition === "NURSE" && roles.some((r) => ([R.NURSE, R.PHYSICIAN, R.BRANCH_MANAGER, R.GROUP_ADMIN, R.CLINIC_ADMIN, R.CLINIC_ASSISTANT, ...DISPATCHER_ROLES] as UserRole[]).includes(r));
    const enabled = m.key === "clinic.homevisits" ? byEdition || roles.includes(R.NURSE) : byRole;
    const blocked = Boolean(profession && NON_PRESCRIBING_PROFESSIONS.includes(profession)) && (m.key === "clinic.visits" || m.key === "clinic.prescriptions");
    const labBlocked = Boolean(profession && LAB_REVIEW_BLOCKED_PROFESSIONS.includes(profession)) && m.key === "clinic.labs";
    const on = enabled && !blocked && !labBlocked;
    return { key: m.key, enabled: on, screens: on ? m.screens : [] };
  });
}

/**
 * wc-staff-app field module `clinic.field`: for NURSE-edition organisations and organisations that enabled pack_physio, for nurses, physicians and
 * physiotherapists (by role or profession). Null for everyone else, so a general clinic's bootstrap is unchanged.
 */
export function fieldModule(u: JwtUser, edition: string, packs: readonly string[], profession?: string | null) {
  const inScope = edition === "NURSE" || packs.includes("pack_physio");
  if (!inScope) return null;
  const roles = effectiveRoles(u);
  const byRole = roles.some((r) => ([R.NURSE, R.PHYSICIAN] as UserRole[]).includes(r)) || profession === "PHYSIOTHERAPIST" || profession === "NURSE";
  if (!byRole) return null;
  return { key: "clinic.field", enabled: true, screens: ["today", "visit", "vitals", "photos", "record", "sign"] };
}

