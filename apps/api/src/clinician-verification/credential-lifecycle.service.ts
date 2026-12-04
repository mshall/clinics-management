import { Injectable, Optional } from "@nestjs/common";
import { ClinicOnboardingWorkflowService, type CredentialChange } from "../onboarding/workflow/clinic-onboarding-workflow.service";

/**
 * Wave 3: the one place PRVER reports a clinician credential change (submitted, verified, rejected, lapsed, revoked). Today it feeds the onboarding
 * workflow (clinic.onboarding_engine); OB-24 adds the Kiorex credential events here. Called after the verification change is committed; it never
 * throws into the caller (each consumer is flag-gated and logs its own failure).
 */
@Injectable()
export class CredentialLifecycleService {
  constructor(@Optional() private readonly workflow?: ClinicOnboardingWorkflowService) {}

  async changed(tenantId: string, userId: string, change: CredentialChange, ctx: { actorId: string | null; eventRef: string }): Promise<void> {
    await this.workflow?.onPrincipalCredential(tenantId, userId, change, { actorId: ctx.actorId ?? "system", eventRef: ctx.eventRef }).catch(() => undefined);
  }
}
