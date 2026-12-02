import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { MessageChannel } from "@prisma/client";
import { commsClient } from "@kiorex/engines";
import { AuditService } from "../audit/audit.service";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { PrismaService } from "../prisma/prisma.service";
import { writeMessagingConsent } from "../patients/messaging-consent-write.service";
import { MESSAGING_CONSENT_MARKETING } from "../patients/messaging-consent.types";
import { outboundIdFromKey, requestForOutbound } from "./comms-hub.mapping";
import { PrismaCommsOutboxStore } from "./prisma-comms-outbox.store";

export type CommsHubMode = "OFF" | "SHADOW" | "PRIMARY";
export const COMMS_FLAG = "clinic.comms_via_hub";
const TICK_MS = 5_000;
const PURGE_MS = 60 * 60_000;
/** ADR-101 retention: contact data in a final outbox row is kept 7 days after the row became final. */
export const COMMS_CONTACT_RETENTION_DAYS = 7;

/**
 * Hub connection from the environment (secrets by reference: the deploy injects them; nothing in code). Absent => the hub path is OFF everywhere,
 * whatever the flag says. KIOREX_COMMS_CALLBACK_SECRET_PREVIOUS supports rotation.
 */
export function commsHubConfig(env: NodeJS.ProcessEnv = process.env) {
  const baseUrl = env.KIOREX_COMMS_URL?.trim();
  const secret = env.KIOREX_COMMS_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  return {
    baseUrl,
    secret,
    productKey: env.KIOREX_COMMS_PRODUCT_KEY?.trim() || "kiorly-clinic",
    callbackSecrets: [env.KIOREX_COMMS_CALLBACK_SECRET, env.KIOREX_COMMS_CALLBACK_SECRET_PREVIOUS].map((s) => s?.trim()).filter((s): s is string => Boolean(s)),
  };
}

const fetchHttp: commsClient.CommsHttp = async (r) => {
  const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body, signal: AbortSignal.timeout(r.timeoutMs) });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { status: res.status, headers, body: await res.text() };
};

/**
 * ADR-101 brief B: the Clinic side of the single communication layer.
 *  - OFF (default): no hub config, flag clinic.comms_via_hub not effective (launch-locked), or no organisation: legacy senders only, nothing reaches the hub.
 *  - SHADOW (flag on, Tenant.commsHubMode null or SHADOW): the legacy sender still sends; the hub gets a dryRun request (sends nothing) and the
 *    comparison is kept on the row (metadata.commsShadow). Never a second real send.
 *  - PRIMARY (flag on, commsHubMode PRIMARY): the row is handed to the durable CommsOutbox in one transaction and the legacy sender is not called.
 *    The dispatcher retries with the same idempotency key while Kiorex is down; status callbacks update the row.
 * Safety alerts (home-visit SOS, critical vitals) stay on their local in-app paths; they are not OutboundMessage rows.
 */
@Injectable()
export class CommsHubService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(CommsHubService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private purgeTimer: ReturnType<typeof setInterval> | null = null;
  readonly config = commsHubConfig();
  readonly client: commsClient.CommsClient | null;
  readonly dispatcher: commsClient.CommsDispatcher | null;
  shadowMatches = 0;
  shadowMismatches = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly flags?: FeatureFlagsService,
    @Optional() private readonly audit?: AuditService,
    @Optional() http?: commsClient.CommsHttp,
  ) {
    this.client = this.config ? new commsClient.CommsClient({ baseUrl: this.config.baseUrl, productKey: this.config.productKey, secret: this.config.secret, http: http ?? fetchHttp }) : null;
    this.dispatcher = this.client ? new commsClient.CommsDispatcher(new PrismaCommsOutboxStore(this.prisma), this.client, { onFinal: (row, out) => this.onFinal(row, out) }) : null;
  }

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    // retention runs whether or not the hub is configured now: rows queued under an earlier configuration still get purged
    this.purgeTimer = setInterval(() => { void this.purgeContactData().catch((e) => this.log.warn(e instanceof Error ? e.message : String(e))); }, PURGE_MS);
    if (!this.dispatcher) return;
    this.timer = setInterval(() => { void this.tick().catch((e) => this.log.warn(e instanceof Error ? e.message : String(e))); }, TICK_MS);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); if (this.purgeTimer) clearInterval(this.purgeTimer); }

  /**
   * ADR-101 retention (hourly): on CommsOutbox rows that became final (SENT, FAILED, EXPIRED) more than 7 days ago, request.recipient keeps only
   * ref, kind and subjectRef, and request.variables is dropped. Rows already reduced are not touched, so a second run changes nothing.
   * updatedAt is left as it was (the final time stays the retention anchor). Returns the number of rows purged.
   */
  async purgeContactData(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - COMMS_CONTACT_RETENTION_DAYS * 86_400_000);
    return this.prisma.$executeRaw`
      UPDATE "CommsOutbox"
      SET "request" = jsonb_set("request" - 'variables', '{recipient}',
            jsonb_strip_nulls(jsonb_build_object('ref', "request"->'recipient'->'ref', 'kind', "request"->'recipient'->'kind', 'subjectRef', "request"->'recipient'->'subjectRef')))
      WHERE "state" IN ('SENT', 'FAILED', 'EXPIRED') AND "updatedAt" < ${cutoff}
        AND ("request" ? 'variables' OR ((COALESCE("request"->'recipient', '{}'::jsonb) - 'ref' - 'kind' - 'subjectRef') <> '{}'::jsonb))`;
  }

  tick() { return this.dispatcher ? this.dispatcher.tick() : Promise.resolve(null); }

  async modeFor(tenantId: string): Promise<CommsHubMode> {
    if (!this.client || !this.flags) return "OFF";
    if (!(await this.flags.isEnabled(tenantId, COMMS_FLAG))) return "OFF";
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { commsHubMode: true } });
    return t?.commsHubMode === "PRIMARY" ? "PRIMARY" : "SHADOW";
  }

  /** PRIMARY: queue the row for the hub and mark it HANDED_OFF, in one transaction. Returns false when the row cannot be mapped (it then stays legacy). */
  async handOff(row: Parameters<typeof requestForOutbound>[0]): Promise<boolean> {
    if (!this.dispatcher) return false;
    const req = requestForOutbound(row);
    if (!req) return false;
    const now = Date.now();
    const ttl = (commsClient.PURPOSE_RUNTIME[req.purpose]?.ttlSeconds ?? 86_400) * 1000;
    await this.prisma.$transaction(async (tx) => {
      const store = new PrismaCommsOutboxStore(tx);
      await store.enqueue({ id: crypto.randomUUID(), orgId: req.orgId, idempotencyKey: req.idempotencyKey, purpose: req.purpose, request: { ...req, expiresAt: new Date(now + ttl).toISOString() }, state: "PENDING", attempts: 0, nextAttemptAt: now, expiresAt: now + ttl, leaseUntil: 0, createdAt: now });
      await tx.outboundMessage.update({ where: { id: row.id }, data: { status: "HANDED_OFF", error: null, failureClass: null } });
    });
    return true;
  }

  /** SHADOW: what the hub would decide (dryRun, nothing sent) vs what the legacy sender just did. Never throws, never sends. */
  async shadow(row: Parameters<typeof requestForOutbound>[0], legacy: { channel: MessageChannel | null; suppressed: boolean }): Promise<void> {
    if (!this.client) return;
    try {
      const req = requestForOutbound(row, { dryRun: true });
      if (!req) return;
      const out = await this.client.send(req);
      const diff = commsClient.shadowDiff({ channel: legacy.channel as commsClient.CommsChannel | null, suppressed: legacy.suppressed }, out);
      if (diff.match) this.shadowMatches++; else this.shadowMismatches++;
      const cur = await this.prisma.outboundMessage.findUnique({ where: { id: row.id }, select: { metadata: true } });
      const meta = cur?.metadata && typeof cur.metadata === "object" && !Array.isArray(cur.metadata) ? (cur.metadata as Record<string, unknown>) : {};
      await this.prisma.outboundMessage.update({ where: { id: row.id }, data: { metadata: { ...meta, commsShadow: diff } } });
    } catch (e) {
      this.log.warn(`comms shadow skipped for ${row.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async onFinal(row: commsClient.CommsOutboxRow, out: commsClient.CommsOutcome | { kind: "expired" }) {
    const id = outboundIdFromKey(row.idempotencyKey);
    if (id && (out.kind === "rejected" || out.kind === "expired" || out.kind === "retry")) {
      await this.prisma.outboundMessage.updateMany({ where: { id, tenantId: row.orgId }, data: { status: "FAILED", failureClass: "HUB", error: out.kind === "expired" ? "HUB_EXPIRED" : out.code } });
    }
    if (id && out.kind === "accepted" && out.status === "SUPPRESSED") {
      await this.prisma.outboundMessage.updateMany({ where: { id, tenantId: row.orgId }, data: { status: "FAILED", failureClass: "CONSENT", error: `HUB_SUPPRESSED${out.suppressedReason ? `:${out.suppressedReason}` : ""}` } });
    }
    await this.audit?.recordEvent({ tenantId: row.orgId, actorId: null, clinicId: null, action: "COMMS_HUB_FINAL", resource: "CommsOutbox", resourceId: row.id, metadata: { purpose: row.purpose, outcome: out.kind, ...(out.kind === "accepted" ? { status: out.status, communicationId: out.communicationId } : out.kind === "expired" ? {} : { code: out.code }) } }).catch(() => undefined);
  }

  /**
   * Status callback (already verified by the controller). Idempotent on the hub's event id; tenant-bound (the event's orgId must own the row).
   * Opt-outs are applied to the Clinic's consent record (E19) through the one write path, which publishes PatientConsentRevoked.
   */
  async applyStatusEvent(ev: commsClient.CommsStatusEvent): Promise<{ applied: boolean; duplicate?: boolean }> {
    const orgId = typeof ev.data.orgId === "string" ? ev.data.orgId : null;
    try {
      await this.prisma.commsInboundEvent.create({ data: { eventId: ev.eventId.slice(0, 200), tenantId: orgId, type: ev.type } });
    } catch {
      return { applied: false, duplicate: true };
    }
    if (!orgId) return { applied: false };
    if (ev.type === "CommunicationOptOutRecorded") {
      const patientId = typeof ev.data.recipientRef === "string" ? ev.data.recipientRef : null;
      if (!patientId) return { applied: false };
      const patient = await this.prisma.patient.findFirst({ where: { id: patientId, tenantId: orgId }, select: { id: true } });
      if (!patient) return { applied: false };
      const channels = ev.data.channel === "ALL" ? [MessageChannel.WHATSAPP, MessageChannel.SMS] : ev.data.channel === "WHATSAPP" || ev.data.channel === "SMS" ? [ev.data.channel as MessageChannel] : [];
      // MARKETING and ALL_NON_ESSENTIAL both withdraw marketing; transactional reminders stay (ADR-101 scenario 6).
      for (const channel of channels) await writeMessagingConsent(this.prisma, { tenantId: orgId, patientId, channel, purpose: MESSAGING_CONSENT_MARKETING, granted: ev.data.lifted === true, source: "kiorex_hub" });
      return { applied: channels.length > 0 };
    }
    const id = outboundIdFromKey(typeof ev.data.idempotencyKey === "string" ? ev.data.idempotencyKey : null);
    if (!id) return { applied: false };
    const at = new Date(ev.occurredAt);
    const data =
      ev.type === "CommunicationDelivered" ? { status: "DELIVERED", deliveredAt: at, sentAt: at }
      : ev.type === "CommunicationRead" ? { status: "READ", readAt: at }
      : { status: "FAILED", failureClass: "HUB", error: typeof ev.data.failureCode === "string" ? ev.data.failureCode.slice(0, 80) : "HUB_FAILED" };
    const r = await this.prisma.outboundMessage.updateMany({ where: { id, tenantId: orgId }, data });
    return { applied: r.count === 1 };
  }
}
