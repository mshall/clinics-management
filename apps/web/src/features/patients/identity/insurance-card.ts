import type { Extracted, RecogniserInfo } from "./identity-api";

/** What staff see and edit for an insurance card photo. Always a SCANNED_NOT_VERIFIED draft: nothing is checked with an insurer. */
export type InsuranceCardValues = { insurer: string; memberId: string; policyNo: string; expiry: string };
export const EMPTY_INSURANCE: InsuranceCardValues = { insurer: "", memberId: "", policyNo: "", expiry: "" };

type Raw = Record<string, unknown> | null | undefined;
const textOf = (e: unknown): string => {
  const v = (e as Extracted<unknown> | null | undefined)?.value;
  return typeof v === "string" ? v : "";
};

/** Maps the server draft to editable form values. Expiry may be a day or a month; a month is shown as YYYY-MM, never padded to a day. */
export function insuranceDraftToValues(draft: Raw): { values: InsuranceCardValues; uncertain: Array<keyof InsuranceCardValues> } {
  const d = draft ?? {};
  const exp = (d.expiry as Extracted<{ date: string; precision: "day" | "month" }> | null | undefined) ?? null;
  const expiry = exp?.value?.date ? (exp.value.precision === "month" ? exp.value.date.slice(0, 7) : exp.value.date) : "";
  const values: InsuranceCardValues = { insurer: textOf(d.insurer), memberId: textOf(d.memberId), policyNo: textOf(d.policyNo), expiry };
  const uncertain = (["insurer", "memberId", "policyNo", "expiry"] as const).filter((k) => values[k] && (d[k] as { uncertain?: boolean } | null)?.uncertain);
  return { values, uncertain };
}

export const insuranceHasValues = (v: InsuranceCardValues): boolean => Object.values(v).some((x) => x.trim());

/** Hint key for a recogniser that could not read the photo (same wording as the ID flow), or null when it read it. */
export const recogniserHintKey = (r: Pick<RecogniserInfo, "status"> | null | undefined): "retake" | "unavailable" | null =>
  r && r.status !== "ok" ? r.status : null;
