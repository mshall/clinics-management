import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Organisation-level choices that were open product decisions. Every default is the behaviour from before the setting existed, so nothing changes
 * until an organisation chooses otherwise.
 */
export const OPERATING_SETTING_DEFS = {
  /** Nurse operations: minutes past the planned start, with nobody on the way, before a visit counts as late. */
  lateVisitMinutes: { type: "int", min: 1, max: 240, default: 15 },
  /** Nurse operations: how far ahead a clinician's re-verification is flagged. */
  credentialWarningDays: { type: "int", min: 1, max: 365, default: 30 },
  /** Insurance queues: days after submission before an unpaid claim line is overdue. */
  claimOverdueDays: { type: "int", min: 1, max: 365, default: 30 },
  /** Private-duty shift hours one clinician may be booked for in a calendar week. Empty means no limit. */
  maxWeeklyShiftHours: { type: "int", min: 8, max: 168, default: null },
  /** Assignment suggestions: leave out clinicians whose travel or daily visit cap does not fit the visit. */
  suggestionsRespectTravelAndDailyCap: { type: "bool", default: false },
  /** Assignment suggestions: rank clinicians with fewer visits in the past week higher. */
  suggestionsBalanceWeeklyWorkload: { type: "bool", default: false },
  /** Findings: report line discounts above this percentage. Empty means discounts are not checked. */
  discountLimitPercent: { type: "int", min: 0, max: 100, default: null },
  /** Check-in, encounter and visit completion: also require date of birth and sex on the chart (emergency charts are exempt). */
  clinicalActionsRequireDateOfBirthAndSex: { type: "bool", default: false },
  /** Home visits: refuse a visit for a patient with no recorded date of birth. */
  homeVisitRequiresDateOfBirth: { type: "bool", default: false },
  /** Refunds: require a second person even below the market approval threshold, and for people who may approve. */
  refundSecondApproverAlways: { type: "bool", default: false },
} as const;

type Defs = typeof OPERATING_SETTING_DEFS;
export type OperatingSettings = { [K in keyof Defs]: Defs[K]["type"] extends "bool" ? boolean : Defs[K]["default"] extends null ? number | null : number };

export const operatingDefaults = (): OperatingSettings =>
  Object.fromEntries(Object.entries(OPERATING_SETTING_DEFS).map(([k, d]) => [k, d.default])) as unknown as OperatingSettings;

/** Returns why a value is not allowed, or null. */
export function operatingSettingError(key: string, value: unknown): string | null {
  if (!Object.hasOwn(OPERATING_SETTING_DEFS, key)) return "is not a known setting";
  const def = OPERATING_SETTING_DEFS[key as keyof Defs];
  if (def.type === "bool") return typeof value === "boolean" ? null : "must be true or false";
  if (value === null && def.default === null) return null;
  return typeof value === "number" && Number.isInteger(value) && value >= def.min && value <= def.max ? null : `must be a whole number from ${def.min} to ${def.max}`;
}

type Db = Pick<PrismaClient | Prisma.TransactionClient, "orgOperatingSettings">;

/** The organisation's settings over the defaults. A stored value that is no longer allowed falls back to its default. */
export async function getOperatingSettings(db: Db, tenantId: string): Promise<OperatingSettings> {
  const row = await db.orgOperatingSettings.findUnique({ where: { tenantId }, select: { settings: true } });
  const out = operatingDefaults() as Record<string, unknown>;
  for (const [k, v] of Object.entries((row?.settings ?? {}) as Record<string, unknown>)) if (!operatingSettingError(k, v)) out[k] = v;
  return out as OperatingSettings;
}
