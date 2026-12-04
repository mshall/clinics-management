import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { MessageChannel, Prisma } from "@prisma/client";
import { isMock } from "../common/provider-mode";
import { PrismaService } from "../prisma/prisma.service";
import { DevInboxRecorder } from "./dev-inbox.recorder";
import { nextRetryAt, workerStatusForFailure } from "./whatsapp-failure-policy";
import { resolveMarketTemplate, whatsAppConfigFromMarket } from "./whatsapp-market-config";
import { DEFAULT_REMINDER_QUICK_REPLIES, WAITLIST_OFFER_QUICK_REPLIES, WAITLIST_OFFER_TEMPLATE_KEY } from "./whatsapp-reply-payloads";
import { resolveMarketForTenant } from "../markets/market-resolver";
import { WhatsAppSendService } from "./whatsapp-send.service";
import { SmsService } from "./providers/sms.service";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { UsageMeterService } from "../usage/usage-meter.service";
import { UsageMetric } from "@prisma/client";
import { CommsHubService } from "../comms-hub/comms-hub.service";

const POLL_MS = 15_000;
const BATCH = 25;

@Injectable()
export class OutboundMessageWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OutboundMessageWorker.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppSendService,
    private readonly consent: MessagingConsentService,
    private readonly usage: UsageMeterService,
    private readonly sms: SmsService,
    @Optional() private readonly hub?: CommsHubService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.processBatch().catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
    }, POLL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async processBatch(): Promise<void> {
    const now = new Date();
    const rows = await this.prisma.outboundMessage.findMany({
      where: {
        status: { in: ["QUEUED", "RETRY"] },
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: { createdAt: "asc" },
      take: BATCH,
    });
    for (const row of rows) {
      // reliability: one row that throws (for example an organisation without a market) is marked FAILED and never stops the rest of the batch
      try {
        await this.processOne(row);
      } catch (e) {
        await this.failRow(row, e);
      }
    }
  }

  /** One queued row (the former loop body, unchanged; `return` ends this row only). */
  private async processOne(row: Awaited<ReturnType<PrismaService["outboundMessage"]["findMany"]>>[number]): Promise<void> {
    if (row.patientId && (await this.consent.isSamplePatient(row.tenantId, row.patientId))) {
      await this.prisma.outboundMessage.update({
        where: { id: row.id },
        data: { status: "FAILED", failureClass: "POLICY", error: "Sample patient — messages are never sent" },
      });
      return;
    }
    // ADR-101: OFF unless the hub is configured AND clinic.comms_via_hub is effective for the organisation (launch-locked).
    const hubMode = this.hub ? await this.hub.modeFor(row.tenantId) : "OFF";
    if (hubMode === "PRIMARY") {
      // the consent and sample rules above and below stay with the Clinic (consent owner, E19); the hub applies its own suppression on top
      if (row.patientId && row.channel !== MessageChannel.EMAIL) {
        try {
          await this.consent.assertCanSend(row.tenantId, row.patientId, row.channel, row.templateKey);
        } catch {
          await this.prisma.outboundMessage.update({ where: { id: row.id }, data: { status: "FAILED", failureClass: "CONSENT", error: "Patient messaging consent not granted" } });
          return;
        }
      }
      if ((await this.hub!.handOff(row)) !== "LEGACY") return; // queued for the hub, or failed locally with the hub's code; the legacy provider is not called
    }
    await this.processLegacy(row);
    if (hubMode === "SHADOW") {
      const after = await this.prisma.outboundMessage.findUnique({ where: { id: row.id }, select: { status: true, failureClass: true } });
      void this.hub!.shadow(row, { channel: after?.status === "SENT" ? row.channel : null, suppressed: after?.failureClass === "CONSENT" });
    }
  }

  /**
   * A row that threw. A deterministic cause (the organisation has no configured market) is FAILED at once with failureClass ROW_ERROR and reason code
   * MARKET_NOT_CONFIGURED; anything unexpected goes through the worker's usual retry and backoff (RETRY, then FAILED after the last attempt), as a
   * failed send does, so a one-off error does not lose the message. Either way the rest of the batch goes on. No message content in the reason.
   */
  private async failRow(row: { id: string; attemptCount: number }, e: unknown): Promise<void> {
    const message = e instanceof Error ? e.message : String(e);
    const config = /not assigned to a launched market|Market pack .* missing/i.test(message);
    const attempt = row.attemptCount + 1;
    const status = config ? "FAILED" : workerStatusForFailure(true, attempt);
    const reason = config ? "MARKET_NOT_CONFIGURED" : `UNEXPECTED: ${(e instanceof Error ? e.name : "Error").slice(0, 40)}`;
    this.log.warn(`outbound message ${row.id} could not be processed (${reason}); the batch continues`);
    await this.prisma.outboundMessage
      .update({ where: { id: row.id }, data: { status, failureClass: "ROW_ERROR", error: reason, attemptCount: attempt, nextRetryAt: status === "RETRY" ? nextRetryAt(attempt) : null } })
      .catch(() => undefined); // the row may be gone (its organisation was deleted)
  }

  /** The Clinic's own senders (unchanged behaviour). */
  private async processLegacy(row: Awaited<ReturnType<PrismaService["outboundMessage"]["findMany"]>>[number]): Promise<void> {
    {
      if (row.channel === MessageChannel.WHATSAPP) {
        await this.processWhatsApp(row);
      } else if (row.channel === MessageChannel.SMS) {
        await this.processSms(row);
      } else if (isMock("email")) {
        // Mock mode (default): "send" into the dev inbox with a deterministic provider id.
        const providerMessageId = `dev-email-${row.id}`;
        await DevInboxRecorder.record({
          channel: "EMAIL",
          tenantId: row.tenantId,
          toAddress: row.toPhone,
          templateKey: row.templateKey,
          bodyText: row.body,
          variables: (row.variablesJson as Record<string, unknown> | null) ?? null,
          providerMessageId,
          relatedId: row.id,
        });
        await this.prisma.outboundMessage.update({
          where: { id: row.id },
          data: { status: "SENT", sentAt: new Date(), providerMessageId, error: null, failureClass: null },
        });
      } else {
        await this.prisma.outboundMessage.update({
          where: { id: row.id },
          data: { status: "FAILED", sentAt: new Date(), error: "Provider not configured", failureClass: "POLICY" },
        });
      }
    }
  }

  /** SMS goes through the SmsService port: mock => dev inbox, real => generic HTTP aggregator (SMS_* env). */
  private async processSms(row: {
    id: string;
    tenantId: string;
    patientId: string | null;
    templateKey: string | null;
    variablesJson: unknown;
    toPhone: string;
    body: string;
    attemptCount: number;
  }): Promise<void> {
    if (row.patientId && !isMock("sms")) {
      try {
        await this.consent.assertCanSend(row.tenantId, row.patientId, MessageChannel.SMS, row.templateKey);
      } catch {
        await this.prisma.outboundMessage.update({
          where: { id: row.id },
          data: { status: "FAILED", failureClass: "CONSENT", error: "Patient messaging consent not granted" },
        });
        return;
      }
    }
    const attempt = row.attemptCount + 1;
    const result = await this.sms.send({
      to: row.toPhone,
      body: row.body,
      reference: row.id,
      tenantId: row.tenantId,
      templateKey: row.templateKey,
      variables: (row.variablesJson as Record<string, unknown> | null) ?? null,
    });
    if (result.ok) {
      await this.prisma.outboundMessage.update({
        where: { id: row.id },
        data: { status: "SENT", sentAt: new Date(), providerMessageId: result.providerMessageId, attemptCount: attempt, error: null, failureClass: null, nextRetryAt: null },
      });
      return;
    }
    const status = workerStatusForFailure(result.retryable, attempt);
    await this.prisma.outboundMessage.update({
      where: { id: row.id },
      data: { status, attemptCount: attempt, error: result.error, failureClass: result.failureClass, nextRetryAt: status === "RETRY" ? nextRetryAt(attempt) : null },
    });
  }

  private async processWhatsApp(row: {
    id: string;
    tenantId: string;
    patientId: string | null;
    templateKey: string | null;
    templateName: string | null;
    variablesJson: unknown;
    toPhone: string;
    body: string;
    attemptCount: number;
    metadata: unknown;
  }): Promise<void> {
    if (row.patientId) {
      try {
        await this.consent.assertCanSend(row.tenantId, row.patientId, MessageChannel.WHATSAPP, row.templateKey);
      } catch {
        await this.prisma.outboundMessage.update({
          where: { id: row.id },
          data: {
            status: "FAILED",
            failureClass: "CONSENT",
            error: "Patient messaging consent not granted",
          },
        });
        return;
      }
    }
    if (!row.templateKey?.trim()) {
      await this.prisma.outboundMessage.update({
        where: { id: row.id },
        data: {
          status: "FAILED",
          failureClass: "POLICY",
          error: "WhatsApp outbound requires templateKey (no free-form outside 24h window)",
        },
      });
      return;
    }
    const variables = this.whatsapp.buildVariablesForOutbound(row.templateKey, row.variablesJson, row.body);
    const ctx = await resolveMarketForTenant(this.prisma, row.tenantId);
    const waConfig = whatsAppConfigFromMarket(ctx.providerConfig);
    const rowMeta = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
    const language = typeof rowMeta.language === "string" ? rowMeta.language : null; // CM04: set only when clinic.patient_profile_v2 chose it
    const marketTpl = resolveMarketTemplate(waConfig, row.templateKey, language);
    const attempt = row.attemptCount + 1;
    const quickReplies =
      row.templateKey === "appointment_reminder_whatsapp"
        ? marketTpl?.quickReplyButtons ?? [...DEFAULT_REMINDER_QUICK_REPLIES]
        : row.templateKey === WAITLIST_OFFER_TEMPLATE_KEY
          ? marketTpl?.quickReplyButtons ?? [...WAITLIST_OFFER_QUICK_REPLIES]
          : marketTpl?.quickReplyButtons;
    const meta =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {};
    const result = await this.whatsapp.sendTemplateForTenant(row.tenantId, row.templateKey, row.toPhone, variables, {
      ...(language ? { language } : {}),
      quickReplies,
      documentLink: typeof meta.documentLink === "string" ? meta.documentLink : undefined,
      documentFilename: typeof meta.documentFilename === "string" ? meta.documentFilename : undefined,
      renderedBody: row.body,
      relatedId: row.id,
    });
    if (result.ok) {
      await this.prisma.outboundMessage.update({
        where: { id: row.id },
        data: {
          status: "SENT",
          sentAt: new Date(),
          providerMessageId: result.providerMessageId,
          templateName: marketTpl?.name ?? row.templateName,
          variablesJson: variables as unknown as Prisma.InputJsonValue,
          attemptCount: attempt,
          error: null,
          failureClass: null,
          nextRetryAt: null,
        },
      });
      await this.usage.incrementOnce(row.tenantId, UsageMetric.WHATSAPP_MESSAGES, `outbound:${row.id}`);
      return;
    }
    const status = workerStatusForFailure(result.retryable, attempt);
    await this.prisma.outboundMessage.update({
      where: { id: row.id },
      data: {
        status,
        attemptCount: attempt,
        error: result.error,
        failureClass: result.failureClass,
        nextRetryAt: status === "RETRY" ? nextRetryAt(attempt) : null,
      },
    });
  }
}