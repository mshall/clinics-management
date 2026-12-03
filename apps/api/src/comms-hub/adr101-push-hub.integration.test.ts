/**
 * ADR-101: staff push (MobilePushService) goes through the Kiorex communication hub as channel PUSH, behind clinic.comms_via_hub (per-org SHADOW /
 * PRIMARY, OFF by default). Real Postgres (private database), fake hub over the injected http port, fake FCM/Expo over MobilePushService.fetchImpl.
 *  - OFF: direct device push exactly as before, nothing reaches the hub;
 *  - SHADOW: direct push once + one dryRun hub request (channel PUSH); the comparison is audited, both when the hub agrees and when it would not send;
 *  - PRIMARY: no direct push; the request is queued on CommsOutbox and the dispatcher delivers it (hub down = stays queued, then sent once);
 *    the hub's status callback updates the in-app row;
 *  - PRIMARY safety alert (SAFETY_ALERT, local-first): hub up = no direct push; hub unreachable or refusing = the Clinic pushes directly and audits why;
 *  - the in-app inbox row is written first in every mode.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { commsClient } from "@kiorex/engines";
import { AuditService } from "../audit/audit.service";
import { MobilePushService } from "../mobile/mobile-push.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { CommsHubService } from "./comms-hub.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const audit = new AuditService(p);
const TOKEN = "ExponentPushToken[adr101-synthetic-0001]";

function fakeHub() {
  const calls: Array<Record<string, any>> = [];
  const st = { down: false, reply: "ACCEPTED" as string, httpStatus: 202 };
  const http: commsClient.CommsHttp = async (r) => {
    if (st.down) throw new Error("ECONNREFUSED");
    const body = JSON.parse(r.body ?? "{}");
    calls.push(body);
    if (st.httpStatus >= 400) return { status: st.httpStatus, headers: {}, body: JSON.stringify({ code: "TEMPLATE_UNKNOWN", message: "synthetic refusal" }) };
    return { status: 202, headers: {}, body: JSON.stringify({ communicationId: `cm_${calls.length}`, status: st.reply, plannedChannels: st.reply === "SUPPRESSED" ? [] : ["PUSH"], ...(st.reply === "SUPPRESSED" ? { suppressedReason: "QUIET_HOURS" } : {}), ...(body.dryRun ? { dryRun: true } : {}) }) };
  };
  return { calls, http, st };
}

function hubService(flagOn: boolean, http: commsClient.CommsHttp) {
  const saved = { ...process.env };
  Object.assign(process.env, { KIOREX_COMMS_URL: "http://hub.invalid", KIOREX_COMMS_SECRET: "comms_dev_secret_change_me", KIOREX_COMMS_CALLBACK_SECRET: "cb" });
  const s = new CommsHubService(p, { isEnabled: async () => flagOn } as never, audit, http);
  process.env = saved;
  return s;
}

describe("ADR-101 staff push through the communication hub (channel PUSH)", () => {
  const stamp = Date.now();
  let tenantId = ""; let userId = "";
  const direct: string[] = [];
  const setMode = (m: "SHADOW" | "PRIMARY") => prisma.tenant.update({ where: { id: tenantId }, data: { commsHubMode: m } });
  const rows = () => prisma.mobilePush.count({ where: { tenantId } });

  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    tenantId = (await prisma.tenant.create({ data: { name: `ADR101P ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    await prisma.clinic.create({ data: { tenantId, nameEn: "Synthetic Hub Clinic", nameAr: "عيادة تجريبية", country: "EG", city: "Cairo", addressEn: "St", addressAr: "شارع", locationUrl: "https://maps.example/h", phone: "+201000000066", email: `adr101p-${stamp}@example.com`, licenseNumber: "ADR101P", defaultCurrency: "EGP" } });
    userId = (await prisma.user.create({ data: { tenantId, email: `adr101p.${stamp}@example.test`, passwordHash: "x", displayName: "Dr Push", role: "PHYSICIAN" } })).id;
    await prisma.mobileDevice.create({ data: { tenantId, userId, deviceId: `dev-${stamp}`, platform: "android", name: "Synthetic phone", tokenHash: "h", pushToken: TOKEN, pushProvider: "expo" } });
    Object.assign(process.env, { MOBILE_PUSH_MODE: "real", PUSH_EXPO_ENABLED: "true" });
    MobilePushService.fetchImpl = (async (url: string) => { direct.push(String(url)); return new Response(JSON.stringify({ data: [{ status: "ok", id: "t1" }] }), { status: 200 }); }) as unknown as typeof fetch;
  });
  beforeEach(() => { direct.length = 0; });
  after(async () => {
    for (const k of ["MOBILE_PUSH_MODE", "PUSH_EXPO_ENABLED"]) delete process.env[k];
    MobilePushService.fetchImpl = undefined;
    for (const m of ["commsOutbox", "auditLog", "mobilePush", "mobileDevice", "user", "clinic"] as const) await (prisma[m] as unknown as { deleteMany: (a: unknown) => Promise<unknown> }).deleteMany({ where: { tenantId } }).catch(() => undefined);
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("OFF (flag off): direct device push exactly as before, nothing reaches the hub", async () => {
    const hub = fakeHub();
    const before0 = await rows();
    const r = await new MobilePushService(p, undefined, hubService(false, hub.http)).send({ tenantId, userId, templateId: "LAB_RESULT_READY" });
    assert.equal(await rows(), before0 + 1, "in-app row written");
    assert.equal(direct.length, 1);
    assert.equal(hub.calls.length, 0);
    assert.equal(r.status, "SENT");
  });

  it("SHADOW: one direct push and one dryRun PUSH request; agreement and disagreement are both audited, never a second send", async () => {
    await setMode("SHADOW");
    const hub = fakeHub();
    const svc = new MobilePushService(p, undefined, hubService(true, hub.http));
    const a = await svc.send({ tenantId, userId, templateId: "PATIENT_CHECKED_IN" });
    assert.equal(direct.length, 1);
    assert.equal(hub.calls.length, 1);
    assert.equal(hub.calls[0]!.dryRun, true);
    assert.deepEqual(hub.calls[0]!.channels, ["PUSH"]);
    assert.equal(hub.calls[0]!.purpose, "STAFF_ALERT");
    assert.equal(hub.calls[0]!.templateKey, "clinic.staff_alert");
    assert.deepEqual(hub.calls[0]!.recipient.push.map((d: { token: string }) => d.token), [TOKEN]);
    assert.ok(!JSON.stringify(hub.calls[0]!.variables).includes("checked"), "no notice text or clinical words in variables");
    const okAudit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "COMMS_HUB_SHADOW_PUSH", resourceId: a.id } });
    assert.equal((okAudit.metadata as Record<string, unknown>).match, true);
    hub.st.reply = "SUPPRESSED";
    const b = await svc.send({ tenantId, userId, templateId: "PATIENT_CHECKED_IN" });
    assert.equal(direct.length, 2, "the legacy sender still sends in SHADOW");
    const miss = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "COMMS_HUB_SHADOW_PUSH", resourceId: b.id } });
    assert.equal((miss.metadata as Record<string, unknown>).match, false);
    assert.equal(await prisma.commsOutbox.count({ where: { tenantId } }), 0, "shadow never queues");
  });

  it("PRIMARY: no direct push; queued on CommsOutbox; hub down keeps it queued; delivered once after recovery; callback updates the row", async () => {
    await setMode("PRIMARY");
    const hub = fakeHub();
    const comms = hubService(true, hub.http);
    const r = await new MobilePushService(p, undefined, comms).send({ tenantId, userId, templateId: "LAB_REPORT_CORRECTED", data: { orderId: "o1" } });
    assert.equal(direct.length, 0);
    assert.equal(r.status, "HANDED_OFF");
    const q = await prisma.commsOutbox.findFirstOrThrow({ where: { tenantId, idempotencyKey: `clinic.push.${r.id}` } });
    assert.equal(q.purpose, "STAFF_ALERT");
    hub.st.down = true;
    await comms.tick();
    assert.equal((await prisma.commsOutbox.findUniqueOrThrow({ where: { id: q.id } })).state, "PENDING");
    hub.st.down = false;
    await prisma.commsOutbox.update({ where: { id: q.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await comms.tick();
    await comms.tick();
    const real = hub.calls.filter((c) => c.idempotencyKey === `clinic.push.${r.id}`);
    assert.equal(real.length, 1, "sent exactly once after recovery");
    assert.notEqual(real[0]!.dryRun, true);
    assert.deepEqual(real[0]!.deepLink, { kind: "ALERT", ref: r.id });
    const applied = await comms.applyStatusEvent({ eventId: `ev-${stamp}`, type: "CommunicationDelivered", occurredAt: new Date().toISOString(), data: { orgId: tenantId, idempotencyKey: `clinic.push.${r.id}` } } as never);
    assert.equal(applied.applied, true);
    assert.equal((await prisma.mobilePush.findUniqueOrThrow({ where: { id: r.id } })).status, "DELIVERED");
  });

  it("PRIMARY safety alert, hub up: offered to the hub at once (SAFETY_ALERT, safety basis), no direct push, nothing queued", async () => {
    await setMode("PRIMARY");
    const hub = fakeHub();
    const queuedBefore = await prisma.commsOutbox.count({ where: { tenantId } });
    const r = await new MobilePushService(p, undefined, hubService(true, hub.http)).send({ tenantId, userId, templateId: "CRITICAL_VITALS" });
    assert.equal(direct.length, 0);
    assert.equal(r.status, "HANDED_OFF");
    assert.equal(hub.calls.length, 1);
    assert.equal(hub.calls[0]!.purpose, "SAFETY_ALERT");
    assert.equal(hub.calls[0]!.consent.basis, "SAFETY");
    assert.equal(await prisma.commsOutbox.count({ where: { tenantId } }), queuedBefore);
  });

  it("PRIMARY safety alert, hub unreachable or refusing: the in-app alert stands and the Clinic pushes to the devices itself, audited", async () => {
    await setMode("PRIMARY");
    for (const mode of ["down", "refused"] as const) {
      direct.length = 0;
      const hub = fakeHub();
      if (mode === "down") hub.st.down = true; else hub.st.httpStatus = 422;
      const before0 = await rows();
      const r = await new MobilePushService(p, undefined, hubService(true, hub.http)).send({ tenantId, userId, templateId: "HOME_SAFETY_ALERT" });
      assert.equal(await rows(), before0 + 1, `${mode}: in-app alert written`);
      assert.equal(direct.length, 1, `${mode}: direct push as the local fallback`);
      assert.deepEqual([r.status, r.provider], ["SENT", "push-local-fallback"]);
      const a = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "COMMS_HUB_SAFETY_LOCAL_FALLBACK", resourceId: r.id } });
      assert.ok(["retry", "rejected"].includes(String((a.metadata as Record<string, unknown>).outcome)));
    }
  });

  it("a non-safety notice in PRIMARY never falls back to a direct push, even with the hub down (it waits in the outbox)", async () => {
    await setMode("PRIMARY");
    const hub = fakeHub(); hub.st.down = true;
    const r = await new MobilePushService(p, undefined, hubService(true, hub.http)).send({ tenantId, userId, templateId: "UPGRADE_REQUEST" });
    assert.equal(direct.length, 0);
    assert.equal(r.status, "HANDED_OFF");
    assert.equal(hub.calls.length, 0);
  });
});
