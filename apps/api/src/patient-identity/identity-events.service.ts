import { Injectable, Logger, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { assertNoPii, eventBuilders, type EventPayloads, type EventType } from "@kiorex/patient-identity";
import { AuditService } from "../audit/audit.service";

/**
 * Minimal-PII identity events built with the package builders (shape check + assertNoPii). The Clinic outbox only carries event types that
 * exist in kiorex-contracts, and the PatientRegistration and PatientIdentity types are not in the contracts yet, so the built event is stored in the
 * audit trail (action PATIENT_IDENTITY_EVENT, metadata.event) ready to be forwarded once a contracts release adds them. Never throws into a caller.
 */
@Injectable()
export class IdentityEventsService {
  private readonly log = new Logger(IdentityEventsService.name);
  constructor(@Optional() private readonly audit?: AuditService) {}

  async emit<T extends EventType>(
    type: T,
    ctx: { tenantId: string; clinicId?: string | null; actorId?: string | null; correlationId?: string; resourceId: string },
    payload: EventPayloads[T],
  ): Promise<void> {
    try {
      const builder = eventBuilders[type] as (e: { eventId: string; occurredAt: string; tenantId: string; correlationId: string }, p: EventPayloads[T]) => unknown;
      const event = builder({ eventId: randomUUID(), occurredAt: new Date().toISOString(), tenantId: ctx.tenantId, correlationId: ctx.correlationId ?? randomUUID() }, payload);
      assertNoPii(event);
      await this.audit?.recordEvent({
        tenantId: ctx.tenantId,
        actorId: ctx.actorId ?? null,
        clinicId: ctx.clinicId ?? null,
        action: "PATIENT_IDENTITY_EVENT",
        resource: "PatientIdentity",
        resourceId: ctx.resourceId,
        metadata: { eventType: type, event },
      });
    } catch (e) {
      this.log.warn(`identity event ${type} not recorded: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
