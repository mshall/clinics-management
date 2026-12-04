/**
 * Reliability (coordinator, 4 Dec 2026): one bad row must never stop the outbound batch. A WhatsApp row whose organisation has no market used to throw
 * out of processBatch, so every row after it in the batch (every clinic's reminders) waited; now that row is marked FAILED with a reason code and the
 * rest of the batch is delivered. Real database; the worker runs in mock mode.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { MessageChannel } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { ConsentPolicyService } from "../compliance/consent-policy.service";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { OutboundMessageWorker } from "./outbound-message.worker";
import { SmsService } from "./providers/sms.service";
import { WhatsAppSendService } from "./whatsapp-send.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);

describe("outbound worker: one bad row never stops the batch", () => {
  let w: World, noMarketTenant = "";
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}ob`);
    noMarketTenant = (await prisma.tenant.create({ data: { name: `No market ${suffix}`, deploymentCell: "frankfurt" } })).id;
  });
  after(async () => {
    await prisma.outboundMessage.deleteMany({ where: { tenantId: { in: [noMarketTenant, w.tenantId] } } });
    await prisma.tenant.delete({ where: { id: noMarketTenant } }).catch(() => undefined);
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("a row whose organisation has no market is FAILED with a reason code; the rows after it in the same batch are still delivered", async () => {
    const audit = new AuditService(p);
    const consent = new MessagingConsentService(p, audit, new ConsentPolicyService(p, audit));
    const worker = new OutboundMessageWorker(p, new WhatsAppSendService(p), consent, { incrementOnce: async () => true } as never, new SmsService());
    const bad = await prisma.outboundMessage.create({ data: { tenantId: noMarketTenant, channel: MessageChannel.WHATSAPP, templateKey: "appointment_reminder_whatsapp", toPhone: "+201000000001", body: "x", status: "QUEUED", createdAt: new Date(Date.now() - 60_000) } });
    const good = await prisma.outboundMessage.create({ data: { tenantId: w.tenantId, channel: MessageChannel.WHATSAPP, templateKey: "appointment_reminder_whatsapp", toPhone: "+201000000002", body: "Reminder", variablesJson: { name: "A", clinic: "B", time: "C" }, status: "QUEUED" } });
    for (let i = 0; i < 5; i++) {
      await worker.processBatch();
      const g = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: good.id } });
      if (g.status !== "QUEUED") break;
    }
    const b = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: bad.id } });
    assert.deepEqual([b.status, b.failureClass, b.error], ["FAILED", "ROW_ERROR", "MARKET_NOT_CONFIGURED"]);
    assert.equal((await prisma.outboundMessage.findUniqueOrThrow({ where: { id: good.id } })).status, "SENT", "the next row is still delivered");
  });

  it("an unexpected error on one row is retried later (not lost) and the batch still continues", async () => {
    const audit = new AuditService(p);
    const consent = new MessagingConsentService(p, audit, new ConsentPolicyService(p, audit));
    const worker = new OutboundMessageWorker(p, new WhatsAppSendService(p), consent, { incrementOnce: async () => true } as never, new SmsService());
    const flaky = await prisma.outboundMessage.create({ data: { tenantId: w.tenantId, channel: MessageChannel.WHATSAPP, templateKey: "appointment_reminder_whatsapp", toPhone: "+201000000003", body: "x", status: "QUEUED", createdAt: new Date(Date.now() - 60_000) } });
    const next = await prisma.outboundMessage.create({ data: { tenantId: w.tenantId, channel: MessageChannel.WHATSAPP, templateKey: "appointment_reminder_whatsapp", toPhone: "+201000000004", body: "Reminder", variablesJson: { name: "A", clinic: "B", time: "C" }, status: "QUEUED" } });
    const w2 = worker as unknown as { processOne(row: { id: string }): Promise<void> };
    const real = w2.processOne.bind(worker);
    w2.processOne = async (row) => { if (row.id === flaky.id) throw new Error("connection reset"); return real(row); };
    for (let i = 0; i < 5; i++) {
      await worker.processBatch();
      if ((await prisma.outboundMessage.findUniqueOrThrow({ where: { id: next.id } })).status !== "QUEUED") break;
    }
    const f = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: flaky.id } });
    assert.deepEqual([f.status, f.failureClass, f.error, f.attemptCount], ["RETRY", "ROW_ERROR", "UNEXPECTED: Error", 1]);
    assert.ok(f.nextRetryAt && f.nextRetryAt.getTime() > Date.now(), "backed off, tried again later");
    assert.equal((await prisma.outboundMessage.findUniqueOrThrow({ where: { id: next.id } })).status, "SENT");
  });
});
