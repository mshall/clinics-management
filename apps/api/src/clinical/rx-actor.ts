import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { effectiveRoles } from "../common/effective-roles";

/**
 * WP2 actor guard for the clinical acts of signing and revoking a prescription.
 * A principal is either a signed-in human or a named non-human actor. Only a human who holds the PHYSICIAN role AND is the visit's prescribing clinician can pass.
 * AI assistants, background jobs, services, administrators, operations staff and every other employee are refused, whatever their other permissions
 * (a tenant owner or a platform administrator is not a prescriber by virtue of ownership). The point is that the refusal does not depend on a route-level decorator.
 */
export type RxPrincipal =
  | { kind: "USER"; user: JwtUser }
  | { kind: "AI" | "JOB" | "SERVICE" | "OPS" | "POLICY" | "SIGNING_PROVIDER"; id?: string };

export const ERX_ACTOR_NOT_ALLOWED = "ERX_ACTOR_NOT_ALLOWED";

const deny = (why: string): never => { throw new ForbiddenException({ message: "Only the prescribing doctor can do this", errorCode: ERX_ACTOR_NOT_ALLOWED, reason: why }); };

/** Returns the doctor's JwtUser, or throws 403 ERX_ACTOR_NOT_ALLOWED. `prescriberUserId` is the visit's clinician. */
export function assertPrescribingDoctor(p: RxPrincipal, o: { tenantId: string; prescriberUserId: string }): JwtUser {
  if (!p || p.kind !== "USER") return deny(p?.kind ?? "NONE");
  const u = p.user;
  if (!u || u.tenantId !== o.tenantId) return deny("TENANT");
  if (!effectiveRoles(u).includes(UserRole.PHYSICIAN)) return deny("NOT_A_PHYSICIAN");
  if (u.userId !== o.prescriberUserId) return deny("NOT_THE_PRESCRIBER");
  return u;
}

/** A doctor acting for themselves (enrolment): same checks, the prescriber is the caller. */
export function assertDoctor(p: RxPrincipal, tenantId: string): JwtUser {
  if (!p || p.kind !== "USER") return deny(p?.kind ?? "NONE");
  return assertPrescribingDoctor(p, { tenantId, prescriberUserId: p.user.userId });
}

/** Only the named non-human actor kinds listed may pass (for example the signing provider callback handler). */
export function assertNonHumanActor(p: RxPrincipal, allowed: readonly string[]): void {
  if (!p || p.kind === "USER" || !allowed.includes(p.kind)) deny(p?.kind ?? "NONE");
}

const on = (v: string | undefined): boolean => ["1", "true", "on"].includes((v ?? "").trim().toLowerCase());
/** Doctor personal signing (enrolment, signing sessions). OFF unless set. */
export const erxDoctorSigningEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => on(env.ERX_DOCTOR_SIGNING);
/** Lifecycle v2: explicit revoke (REVOKED, distinct from CANCELLED) and Rx expiry shown on public verification. OFF unless set. */
export const erxLifecycleV2Enabled = (env: NodeJS.ProcessEnv = process.env): boolean => on(env.ERX_LIFECYCLE_V2);
