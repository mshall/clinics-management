import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import { ClinicProviderHost } from "../provider-host/provider-host.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { MobilePushService } from "./mobile-push.service";

/** E38 push through the shared provider host, FIXTURE_TESTED only. With the flag OFF the old sender runs exactly as before (proved with a counting fake fetch). */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const stamp = Date.now();

describe("E38 push via the provider host", () => {
  let tenantId: string; let userId: string; const calls: string[] = [];
  before(async () => {
    await prisma.$connect();
    const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
    tenantId = (await prisma.tenant.create({ data: { name: `E38 ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId } })).id;
    userId = (await prisma.user.create({ data: { tenantId, email: `e38.${stamp}@example.com`, passwordHash: "x", displayName: "d", role: UserRole.PHYSICIAN } })).id;
    await prisma.mobileDevice.create({ data: { tenantId, userId, deviceId: `d-${stamp}`, platform: "ios", name: "phone", tokenHash: "h", pushToken: "ExponentPushToken[e38abc]", pushProvider: "expo" } });
    MobilePushService.fetchImpl = (async (url: string) => { calls.push(String(url)); return new Response(JSON.stringify({ data: [{ status: "ok", id: "t1" }] }), { status: 200 }); }) as unknown as typeof fetch;
    process.env.MOBILE_PUSH_MODE = "real"; process.env.PUSH_EXPO_ENABLED = "true";
  });
  after(async () => { for (const k of ["MOBILE_PUSH_MODE", "PUSH_EXPO_ENABLED", "PROVIDER_PUSH_ENABLED"]) delete process.env[k]; MobilePushService.fetchImpl = undefined; await prisma.$disconnect(); });

  it("flag OFF: the existing sender is used (one call to the Expo endpoint), no provider audit row", async () => {
    delete process.env.PROVIDER_PUSH_ENABLED; calls.length = 0;
    const svc = new MobilePushService(p, new ClinicProviderHost(p));
    await svc.send({ tenantId, userId, templateId: "TEST" });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes("exp.host"));
    assert.equal(Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("select count(*) n from provider_audit where org_id=$1", tenantId))[0].n), 0);
  });

  it("flag ON: the send goes through the host (audited, SIMULATED fixture), the old sender is not called", async () => {
    process.env.PROVIDER_PUSH_ENABLED = "true"; calls.length = 0;
    const svc = new MobilePushService(p, new ClinicProviderHost(p));
    const row = await svc.send({ tenantId, userId, templateId: "TEST" });
    assert.equal(calls.length, 0);
    const a = await prisma.$queryRawUnsafe<{ provenance: string; operation: string }[]>("select provenance, operation from provider_audit where org_id=$1", tenantId);
    assert.equal(a.length, 1);
    assert.equal(a[0].provenance, "SIMULATED");
    assert.ok(row.id);
  });

  it("without a host injected the service behaves as before even with the flag on", async () => {
    process.env.PROVIDER_PUSH_ENABLED = "true"; calls.length = 0;
    await new MobilePushService(p).send({ tenantId, userId, templateId: "TEST" });
    assert.equal(calls.length, 1);
  });
});
