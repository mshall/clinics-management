import { Injectable, Logger } from "@nestjs/common";
import type { providerOnboardingWorkflow as wf } from "@kiorex/engines";

/**
 * Wave 3: the Clinic mirrors its onboarding record to Kiorex's saved provider application (close-platform wave 2, OB-09 ProviderApplication API).
 * That API is not built yet, so the port is MOCK: it keeps the last snapshot per organisation in memory and logs ids and statuses only (no PHI). The
 * real adapter will send ids, statuses and task states through the signed platform call once OB-09 is published.
 */
export type ApplicationSnapshot = { applicationId: string; orgRef: string; status: wf.OnboardingRecord["status"]; revision: number; tasks: Record<string, string>; restrictedCapabilities: string[]; policyVersion: string };

export abstract class ProviderApplicationPort {
  abstract readonly mode: "MOCK" | "LIVE";
  abstract mirror(s: ApplicationSnapshot): Promise<void>;
}

@Injectable()
export class MockProviderApplicationPort extends ProviderApplicationPort {
  readonly mode = "MOCK" as const;
  private readonly log = new Logger("ProviderApplicationPort(MOCK)");
  readonly last = new Map<string, ApplicationSnapshot>();
  async mirror(s: ApplicationSnapshot): Promise<void> {
    this.last.set(s.orgRef, s);
    this.log.debug(`mirror ${s.applicationId} ${s.status} r${s.revision}`);
  }
}

export const snapshotOf = (r: wf.OnboardingRecord): ApplicationSnapshot => ({
  applicationId: r.applicationId, orgRef: r.orgRef, status: r.status, revision: r.revision, policyVersion: r.policyVersion,
  tasks: Object.fromEntries(Object.values(r.tasks).map((t) => [t.key, t.status])), restrictedCapabilities: r.restrictedCapabilities,
});
