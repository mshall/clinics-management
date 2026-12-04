/**
 * E09 composition for Clinic / Nurse ON-04: policy pack requirements + activation
 * gate *advice* from `@kiorex/engines` providerOnboarding. CR-01 activation in
 * OnboardingService stays authoritative for SaaS go-live; this never auto-approves
 * credentials or marketplace listing (ADR-109).
 */
import { providerOnboarding } from "@kiorex/engines";

export type ClinicProviderPolicyDto = {
  policyVersion: string;
  countryCode: string;
  vertical: providerOnboarding.VerticalKind;
  operatingMode: providerOnboarding.OperatingMode;
  organizationType: providerOnboarding.OrganizationType;
  documents: Array<{ key: string; kind: string; required: boolean }>;
  credentials: Array<{ key: string; kind: string; required: boolean; registry?: string }>;
  activationGates: providerOnboarding.ActivationGates;
  risk: { tier: providerOnboarding.RiskTier; reasons: string[]; forceManualReview: boolean };
  /** Always false while verificationMode is FIXTURE/SIMULATED. */
  straightThroughEligible: boolean;
  /** Reminder for clients: AI/OCR never settles mandatory credentials. */
  productionVerificationRequired: true;
  /** Live EMS/EDA/MOH APIs await founder confirmation — human verification remains mandatory. */
  governmentRegistryIntegration: "AWAITING_HUMAN_CONFIRMATION";
};

export function clinicProviderPolicy(input: {
  edition: "CLINIC" | "NURSE";
  marketCode?: string | null;
  /** STANDALONE SaaS vs marketplace connect intent from kiorexConnect.status. */
  kiorexConnectStatus?: string | null;
  clinicCount: number;
  doctorVerified: boolean;
  agreementsSigned?: boolean;
  subscriptionReady?: boolean;
}): ClinicProviderPolicyDto {
  const pack = providerOnboarding.EGYPT_POLICY_PACK_V1;
  const vertical: providerOnboarding.VerticalKind = input.edition === "NURSE" ? "NURSE" : "CLINIC";
  const organizationType: providerOnboarding.OrganizationType =
    input.clinicCount > 1 ? "MULTI_BRANCH" : "SINGLE_BRANCH";
  const connect = (input.kiorexConnectStatus ?? "").toUpperCase();
  const marketplaceIntent = ["REQUESTED", "CHANGES_REQUESTED", "APPROVED", "PAUSED", "LIVE"].includes(connect);
  const operatingMode: providerOnboarding.OperatingMode = marketplaceIntent ? "COMBINED" : "KIORLY_STANDALONE";
  const req = providerOnboarding.requirementsFor(pack, {
    verticals: [vertical],
    organizationType,
    operatingMode,
  });
  // Product ON-04 uses real clinician verification for CR-01 adjacent gates, but
  // government registry lookup remains FIXTURE until EMS/EDA/MOH adapters are live.
  const draft = providerOnboarding.seedRequiredTasks(
    {
      applicationId: "clinic-on04",
      countryCode: (input.marketCode ?? "EG").toUpperCase().slice(0, 2) || "EG",
      verticals: [vertical],
      organizationType,
      operatingMode,
      status: "CONFIGURATION_IN_PROGRESS",
      verificationMode: "FIXTURE",
      tasks: input.doctorVerified
        ? { professional_licence: "VERIFIED", ems_licence: "SUBMITTED" }
        : {},
      riskSignals: [],
      agreementsSigned: Boolean(input.agreementsSigned),
      subscriptionReady: Boolean(input.subscriptionReady),
      payReady: false,
      workspaceProvisioned: true,
      marketplaceEligible: marketplaceIntent && input.doctorVerified,
      policyVersion: pack.version,
    },
    pack,
  );
  const risk = providerOnboarding.assessRisk(draft, pack);
  return {
    policyVersion: pack.version,
    countryCode: pack.countryCode,
    vertical,
    operatingMode,
    organizationType,
    documents: req.documents.map((d) => ({ key: d.key, kind: d.kind, required: d.required })),
    credentials: req.credentials.map((c) => ({
      key: c.key,
      kind: c.kind,
      required: c.required,
      ...(c.registry ? { registry: c.registry } : {}),
    })),
    activationGates: providerOnboarding.activationGates(draft, risk),
    risk,
    straightThroughEligible: providerOnboarding.straightThroughEligible(draft, pack),
    productionVerificationRequired: true,
    governmentRegistryIntegration: "AWAITING_HUMAN_CONFIRMATION",
  };
}
