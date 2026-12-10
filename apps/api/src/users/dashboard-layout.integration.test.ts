import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import type { PrismaService } from "../prisma/prisma.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { DashboardLayoutController } from "./dashboard-layout.controller";

const prisma = createPrismaClient();
const api = new DashboardLayoutController(prisma as unknown as PrismaService);

const layout = (extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1, templateId: "clinic-home", templateVersion: 1, dashboardId: "clinic-home",
  instances: [{ instanceId: "patients-1", typeId: "patients", schemaVersion: 1, size: "s", hidden: false, note: "free text is dropped" }],
  ...extra,
});

describe("dashboard layout preference", () => {
  let tenantId: string;
  let me: JwtUser;
  let other: JwtUser;

  before(async () => {
    await prisma.$connect();
    const base = await prisma.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    tenantId = (await prisma.tenant.create({ data: { name: `DASH ${Date.now()}`, deploymentCell: base.deploymentCell, marketId: base.marketId } })).id;
    const user = async (n: string) => {
      const u = await prisma.user.create({ data: { tenantId, email: `dash.${n}.${Date.now()}@example.com`, passwordHash: "x", displayName: n, role: UserRole.GROUP_ADMIN } });
      return { userId: u.id, tenantId, role: u.role } as unknown as JwtUser;
    };
    me = await user("me");
    other = await user("other");
  });

  after(async () => {
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("saves, reloads, refuses a stale revision and never shows another person's layout", async () => {
    assert.deepEqual(await api.read(me, "clinic-home", "clinic"), { layout: null, revision: null });
    assert.deepEqual(await api.save(me, "clinic-home", "clinic", { layout: layout(), revision: null }), { ok: true, revision: "1" });
    const saved = await api.read(me, "clinic-home", "clinic");
    assert.equal(saved.revision, "1");
    assert.ok(!JSON.stringify(saved.layout).includes("free text"));
    assert.deepEqual(await api.save(me, "clinic-home", "clinic", { layout: layout(), revision: "1" }), { ok: true, revision: "2" });
    const stale = (await api.save(me, "clinic-home", "clinic", { layout: layout(), revision: "1" })) as { ok: boolean; revision: string };
    assert.equal(stale.ok, false);
    assert.equal(stale.revision, "2");
    const secondFirstSave = (await api.save(me, "clinic-home", "clinic", { layout: layout(), revision: null })) as { ok: boolean };
    assert.equal(secondFirstSave.ok, false);
    assert.deepEqual(await api.read(other, "clinic-home", "clinic"), { layout: null, revision: null });
  });

  it("rejects bad keys, another dashboard's layout and junk", async () => {
    await assert.rejects(api.save(me, "../x", "clinic", { layout: layout(), revision: null }), /not valid/);
    await assert.rejects(api.save(me, "other", "clinic", { layout: layout(), revision: null }), /another dashboard/);
    await assert.rejects(api.save(me, "clinic-home", "clinic", { layout: { instances: "x" }, revision: null }), /not a dashboard layout/);
  });
});
