/**
 * WP4: the eight-verdict model on the Clinic's public verify answer. Same keys and rules as the Platform gateway (rx-verify.core.ts): independent verdicts,
 * overall is derived and is never GREEN while any verdict is UNKNOWN. The Clinic can establish authenticity, snapshot integrity and lifecycle itself; the
 * rest (certificate at signing, trusted timestamp, dispensing, regulatory, remaining quantity) is UNKNOWN here until a provider, the policy engine and the
 * pharmacy entitlement ledger supply it. Nothing here claims legal validity.
 */
export const RX_VERDICT_KEYS = ["authenticity", "cryptographicIntegrity", "certificateValidityAtSigning", "timestampEvidence", "lifecycleStatus", "dispensingEligibility", "regulatoryEligibility", "remainingQuantity"] as const;
export type RxVerdictKey = (typeof RX_VERDICT_KEYS)[number];
export type RxVerdict = "GREEN" | "AMBER" | "RED" | "UNKNOWN";
export type RxVerdicts = Record<RxVerdictKey, RxVerdict>;

export function overallVerdict(v: RxVerdicts): RxVerdict {
  const all = RX_VERDICT_KEYS.map((k) => v[k]);
  if (all.includes("RED")) return "RED";
  if (all.includes("UNKNOWN")) return "UNKNOWN";
  if (all.includes("AMBER")) return "AMBER";
  return "GREEN";
}

export const verdictModelEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.ERX_VERDICT_MODEL === "true";

export type ClinicVerdictFacts = {
  lifecycle: "ACTIVE" | "EXPIRED" | "REVOKED" | "SUPERSEDED";
  /** snapshotIntegrityOk: the stored digest matches the stored content. */
  integrityOk: boolean;
  /** Legacy records carry no signature artefact: integrity cannot be claimed. */
  legacy: boolean;
};

export function clinicVerdicts(f: ClinicVerdictFacts): RxVerdicts {
  const active = f.lifecycle === "ACTIVE";
  return {
    authenticity: "GREEN", // the token resolved to a record of this clinic
    cryptographicIntegrity: f.legacy ? "UNKNOWN" : f.integrityOk ? "GREEN" : "RED",
    certificateValidityAtSigning: "UNKNOWN",
    timestampEvidence: "UNKNOWN",
    lifecycleStatus: active ? "GREEN" : "RED",
    dispensingEligibility: active ? "UNKNOWN" : "RED",
    regulatoryEligibility: "UNKNOWN",
    remainingQuantity: "UNKNOWN",
  };
}
