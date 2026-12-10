import { BadRequestException } from "@nestjs/common";

/**
 * Server-side minimum of the clinic/nurse "standard" registration policy (L1: name and a mobile contact), for the write paths that do not go
 * through registration validation: profile updates, platform admin edits and system imports.
 *
 * Emergency charts are exempt by design (the policy never blocks emergency care): they are created without a phone, and an update never has to add one.
 */
export type IdentityMinimum = { firstNameEn?: string | null; lastNameEn?: string | null; phone?: string | null };

/** Same floor as patient registration (patients/patient-phone MIN_PHONE_DIGITS). */
export const REGISTRATION_MIN_PHONE_DIGITS = 5;

const FIELDS = ["firstNameEn", "lastNameEn", "phone"] as const;

function holds(field: (typeof FIELDS)[number], value: string | null | undefined): boolean {
  const v = (value ?? "").trim();
  if (field === "phone") return v.replace(/\D/g, "").length >= REGISTRATION_MIN_PHONE_DIGITS;
  return v.length > 0;
}

function reject(missing: string[]): never {
  throw new BadRequestException({
    code: "REGISTRATION_POLICY_UNMET",
    message: `Patient registration requires ${missing.join(", ")}`,
    missing,
  });
}

/** A new chart must meet the minimum. */
export function assertMinimumIdentity(record: IdentityMinimum): void {
  const missing = FIELDS.filter((f) => !holds(f, record[f]));
  if (missing.length) reject(missing);
}

/**
 * An edit may not take away what the chart already holds. Fields absent from `patch` (undefined) are untouched, and a legacy chart that never
 * met the minimum is not blocked from unrelated edits.
 */
export function assertIdentityNotRemoved(before: IdentityMinimum, patch: IdentityMinimum): void {
  const removed = FIELDS.filter((f) => patch[f] !== undefined && patch[f] !== before[f] && holds(f, before[f]) && !holds(f, patch[f]));
  if (removed.length) reject(removed);
}
