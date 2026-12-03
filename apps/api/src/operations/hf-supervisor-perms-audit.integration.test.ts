/**
 * Hotfix (2 Dec 2026): Group Supervisor can delete operations, three access levels enforced server-side,
 * and the organization audit shows deletes and permission changes. Synthetic tenants only.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { OperationStatus, Prisma, RevenueStatus, UserRole } from "@prisma/client";
import { AdminService } from "../admin/admin.service";
import type { JwtUser } from "../auth/jwt-user";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { UserClinicPrivilegeGrantsService } from "../user-clinic-privilege-grants/user-clinic-privilege-grants.service";
import { NavTabAccessService } from "../user-nav-tabs/nav-tab-access.service";
import { TenantRoleNavTabsService } from "../user-nav-tabs/tenant-role-nav-tabs.service";
import { UserNavTabsService } from "../user-nav-tabs/user-nav-tabs.service";
import { OperationsController } from "./operations.controller";
import { OperationsService } from "./operations.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const deletedFiles: string[] = [];
const uploads = {
  put: async () => undefined,
  deleteObject: async (_ns: string, key: string) => {
    deletedFiles.push(key);
  },
} as never;
const roleNav = new TenantRoleNavTabsService(p);
const navTabs = new NavTabAccessService(p, roleNav);
const opsService = new OperationsService(p, uploads, { enqueueProcessDocument: async () => undefined } as never);
const ops = new OperationsController(opsService, navTabs);
const userNav = new UserNavTabsService(p, roleNav, new UserClinicPrivilegeGrantsService(p));
const admin = new AdminService(p, uploads, {} as never, {} as never);
const stamp = Date.now();

const status = (e: unknown) => (e as { status?: number; getStatus?: () => number }).getStatus?.() ?? (e as { status?: number }).status;
const forbidden = (e: unknown) => status(e) === 403;
const notFound = (e: unknown) => status(e) === 404;

type Org = {
  tenantId: string;
  clinicId: string;
  otherClinicId: string;
  patientId: string;
  users: Record<string, JwtUser>;
};

async function makeOrg(tag: string): Promise<Org> {
  const base = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: true } });
  const tenantId = (
    await prisma.tenant.create({
      data: { name: `HF ${tag} ${stamp}`, deploymentCell: base.tenant.deploymentCell, marketId: base.tenant.marketId },
    })
  ).id;
  const mkClinic = async (suffix: string) =>
    (
      await prisma.clinic.create({
        data: {
          tenantId,
          nameEn: `HF ${tag}${suffix}`,
          nameAr: "فرع",
          country: base.country,
          city: base.city,
          addressEn: "St",
          addressAr: "ش",
          locationUrl: "https://maps.example/hf",
          timezone: base.timezone,
          phone: base.phone,
          email: `hf.${tag}${suffix}.${stamp}@example.com`,
          licenseNumber: `HF-${tag}${suffix}-${stamp}`,
          defaultCurrency: base.defaultCurrency,
        },
      })
    ).id;
  const clinicId = await mkClinic("1");
  const otherClinicId = await mkClinic("2");
  const users: Record<string, JwtUser> = {};
  const mk = async (key: string, role: UserRole) => {
    const u = await prisma.user.create({
      data: { tenantId, email: `hf.${tag}.${key}.${stamp}@example.com`, passwordHash: "x", displayName: `HF ${key}`, role },
    });
    users[key] = { userId: u.id, tenantId, email: u.email, role, additionalRoles: [] } as unknown as JwtUser;
  };
  await mk("groupAdmin", UserRole.GROUP_ADMIN);
  await mk("supervisor", UserRole.GROUP_SUPERVISOR);
  await mk("doctor", UserRole.PHYSICIAN);
  await mk("receptionist", UserRole.RECEPTIONIST);
  await mk("callCenter", UserRole.CALL_CENTER);
  await mk("clinicAdmin", UserRole.CLINIC_ADMIN);
  await mk("branchManager", UserRole.BRANCH_MANAGER);
  // Clinic admin is scoped to clinic 2 only.
  await prisma.clinicAdminScope.create({ data: { tenantId, userId: users.clinicAdmin!.userId, clinicId: otherClinicId } });
  const patientId = (
    await prisma.patient.create({
      data: {
        tenantId,
        mrn: `HF-${tag}-${stamp}`,
        firstNameEn: "Hf",
        lastNameEn: tag,
        gender: "UNKNOWN",
        phone: `+2010777${tag === "A" ? "21001" : "21002"}`,
      },
    })
  ).id;
  return { tenantId, clinicId, otherClinicId, patientId, users };
}

async function makeOperation(o: Org, opts: { paid?: number; clinicId?: string } = {}) {
  const op = await prisma.operation.create({
    data: {
      tenantId: o.tenantId,
      clinicId: opts.clinicId ?? o.clinicId,
      patientId: o.patientId,
      clinicianId: o.users.doctor!.userId,
      operationDate: new Date(),
      totalCost: 1000,
      downPayment: opts.paid ?? 0,
      paidAmount: opts.paid ?? 0,
      status: OperationStatus.BOOKED,
      comments: "patient is diabetic (clinical note)",
    },
  });
  await prisma.operationDocument.create({
    data: {
      tenantId: o.tenantId,
      operationId: op.id,
      originalFileName: "consent.pdf",
      mimeType: "application/pdf",
      sizeBytes: 10,
      relativePath: `hf/${op.id}/consent.pdf`,
    },
  });
  if (opts.paid) {
    await prisma.revenueEntry.create({
      data: {
        tenantId: o.tenantId,
        clinicId: o.clinicId,
        operationId: op.id,
        category: "OPERATION",
        description: "Down payment",
        grossAmount: new Prisma.Decimal(opts.paid),
        taxAmount: new Prisma.Decimal(0),
        netAmount: new Prisma.Decimal(opts.paid),
        status: RevenueStatus.POSTED,
        currency: "EGP",
        postedAt: new Date(),
      },
    });
  }
  return op.id;
}

async function setLevel(o: Org, userKey: string, tabs: Record<string, "read" | "edit" | "write">) {
  const u = o.users[userKey]!;
  await prisma.userNavTabGrant.upsert({
    where: { tenantId_userId: { tenantId: o.tenantId, userId: u.userId } },
    create: { tenantId: o.tenantId, userId: u.userId, tabKeys: [...Object.keys(tabs), "profile"], tabAccessModes: tabs },
    update: { tabKeys: [...Object.keys(tabs), "profile"], tabAccessModes: tabs },
  });
}

async function clearGrant(o: Org, userKey: string) {
  await prisma.userNavTabGrant.deleteMany({ where: { tenantId: o.tenantId, userId: o.users[userKey]!.userId } });
}

describe("HF-2026-12-02 operation delete, access levels and org audit", () => {
  let A: Org;
  let B: Org;

  before(async () => {
    await prisma.$connect();
    A = await makeOrg("A");
    B = await makeOrg("B");
  });

  after(async () => {
    for (const o of [A, B]) {
      if (!o) continue;
      await prisma.operation.deleteMany({ where: { tenantId: o.tenantId } }).catch(() => undefined);
      await prisma.auditLog.deleteMany({ where: { tenantId: o.tenantId } }).catch(() => undefined);
      await prisma.tenant.delete({ where: { id: o.tenantId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  describe("fix 1: delete an operation", () => {
    it("Group Supervisor deletes an operation in their organization; posted revenue is voided and an audit row with a masked snapshot is written", async () => {
      const id = await makeOperation(A, { paid: 250 });
      const res = await ops.remove(A.users.supervisor!, id);
      assert.deepEqual(res, { ok: true, id });
      assert.equal(await prisma.operation.findUnique({ where: { id } }), null);
      const rev = await prisma.revenueEntry.findMany({ where: { tenantId: A.tenantId, description: "Down payment" } });
      assert.ok(rev.length >= 1);
      assert.ok(rev.every((r) => r.status !== RevenueStatus.POSTED), "posted revenue must be voided");
      assert.ok(rev.every((r) => r.operationId === null), "revenue rows are kept and detached");
      assert.ok(deletedFiles.includes(`hf/${id}/consent.pdf`), "stored file removed");
      const audit = await prisma.auditLog.findMany({ where: { tenantId: A.tenantId, resourceId: id, action: "DELETE_OPERATION" } });
      assert.equal(audit.length, 1);
      assert.equal(audit[0]!.actorId, A.users.supervisor!.userId);
      const meta = audit[0]!.metadata as { outcome: string; before: Record<string, unknown>; after: unknown };
      assert.equal(meta.outcome, "SUCCESS");
      assert.equal(meta.after, null);
      assert.equal(meta.before.status, "BOOKED");
      assert.equal(meta.before.comments, "[redacted]", "clinical free text never copied to the audit trail");
      assert.ok(!JSON.stringify(meta).includes("diabetic"));
      assert.equal(audit[0]!.patientMrn, `HF-A-${stamp}`);
    });

    it("Group Admin can delete too", async () => {
      const id = await makeOperation(A);
      await ops.remove(A.users.groupAdmin!, id);
      assert.equal(await prisma.operation.findUnique({ where: { id } }), null);
    });

    for (const key of ["doctor", "receptionist", "callCenter", "clinicAdmin", "branchManager"]) {
      it(`${key} cannot delete an operation (403) and the record is untouched`, async () => {
        const id = await makeOperation(A);
        await assert.rejects(() => ops.remove(A.users[key]!, id), forbidden);
        assert.ok(await prisma.operation.findUnique({ where: { id } }));
      });
    }

    it("cross-tenant: organization B's supervisor and admin get 404 for A's operation, and it survives", async () => {
      const id = await makeOperation(A);
      await assert.rejects(() => ops.remove(B.users.supervisor!, id), notFound);
      await assert.rejects(() => ops.remove(B.users.groupAdmin!, id), notFound);
      assert.ok(await prisma.operation.findUnique({ where: { id } }));
      assert.equal(await prisma.auditLog.count({ where: { tenantId: B.tenantId, resourceId: id } }), 0);
    });

    it("a supervisor with Edit Access or View Access on Operations cannot delete; Full Access can", async () => {
      const id = await makeOperation(A);
      await setLevel(A, "supervisor", { operations: "edit" });
      await assert.rejects(() => ops.remove(A.users.supervisor!, id), forbidden);
      await setLevel(A, "supervisor", { operations: "read" });
      await assert.rejects(() => ops.remove(A.users.supervisor!, id), forbidden);
      assert.ok(await prisma.operation.findUnique({ where: { id } }));
      await setLevel(A, "supervisor", { operations: "write" });
      await ops.remove(A.users.supervisor!, id);
      assert.equal(await prisma.operation.findUnique({ where: { id } }), null);
      await clearGrant(A, "supervisor");
    });
  });

  describe("fix 2: three access levels", () => {
    it("GET returns the saved level per tab (no misleading default) and role defaults come back as not set", async () => {
      await clearGrant(A, "receptionist");
      const none = await userNav.getForUser(A.tenantId, A.users.receptionist!.userId, A.users.groupAdmin!);
      assert.equal(none.accessSource, "role");
      assert.equal(none.tabAccessLevels, null);
      await setLevel(A, "receptionist", { operations: "read", appointments: "edit", patients: "write" });
      const got = await userNav.getForUser(A.tenantId, A.users.receptionist!.userId, A.users.groupAdmin!);
      assert.equal(got.accessSource, "user");
      assert.deepEqual(got.tabAccessLevels, { operations: "view", appointments: "edit", patients: "full" });
    });

    it("saving levels stores them, is enforced by the API (edit mutates but never deletes) and writes one audit row with before/after", async () => {
      const target = A.users.supervisor!;
      await clearGrant(A, "supervisor");
      const saved = await userNav.setForUser(
        A.tenantId,
        target.userId,
        ["operations", "appointments", "patients", "profile"],
        A.users.groupAdmin!,
        undefined,
        { operations: "edit", appointments: "view", patients: "full" },
      );
      assert.deepEqual(saved.tabAccessLevels, { operations: "edit", appointments: "view", patients: "full" });
      const row = await prisma.userNavTabGrant.findUniqueOrThrow({
        where: { tenantId_userId: { tenantId: A.tenantId, userId: target.userId } },
      });
      assert.deepEqual(row.tabAccessModes, { operations: "edit", appointments: "read", patients: "write" });

      assert.equal(await navTabs.canMutateTab(target, "operations", new Set([UserRole.GROUP_SUPERVISOR])), true);
      assert.equal(await navTabs.canDeleteTab(target, "operations", new Set([UserRole.GROUP_SUPERVISOR])), false);
      assert.equal(await navTabs.canMutateTab(target, "appointments", new Set([UserRole.GROUP_SUPERVISOR])), false);
      assert.equal(await navTabs.canDeleteTab(target, "patients", new Set([UserRole.GROUP_SUPERVISOR])), true);

      const audit = await prisma.auditLog.findMany({
        where: { tenantId: A.tenantId, action: "USER_ACCESS_LEVELS_CHANGED", resourceId: target.userId },
        orderBy: { createdAt: "desc" },
      });
      assert.equal(audit.length, 1);
      const meta = audit[0]!.metadata as { before: { source: string }; after: { accessLevels: Record<string, string> } };
      assert.equal(meta.before.source, "role");
      assert.deepEqual(meta.after.accessLevels, { operations: "edit", appointments: "view", patients: "full" });
      await clearGrant(A, "supervisor");
    });

    it("compat on a synthetic copy of legacy grants: read stays View, write or missing stays Full, and nobody's effective access changes", async () => {
      // Legacy shapes found before the hotfix: {read|write} tokens, or null modes (all write).
      const legacy: Array<{ key: string; modes: Record<string, string> | null }> = [
        { key: "receptionist", modes: { operations: "read", appointments: "write" } },
        { key: "callCenter", modes: null },
        { key: "branchManager", modes: { patients: "read" } },
      ];
      const tabs = ["operations", "appointments", "patients"];
      for (const g of legacy) {
        const u = A.users[g.key]!;
        await prisma.userNavTabGrant.upsert({
          where: { tenantId_userId: { tenantId: A.tenantId, userId: u.userId } },
          create: { tenantId: A.tenantId, userId: u.userId, tabKeys: [...tabs, "profile"], tabAccessModes: g.modes ?? Prisma.DbNull },
          update: { tabKeys: [...tabs, "profile"], tabAccessModes: g.modes ?? Prisma.DbNull },
        });
        const view = await userNav.getForUser(A.tenantId, u.userId, A.users.groupAdmin!);
        for (const tab of tabs) {
          const legacyMode = g.modes?.[tab] === "read" ? "read" : "write";
          assert.equal(view.tabAccessLevels?.[tab], legacyMode === "read" ? "view" : "full", `${g.key}/${tab}`);
          const roles = new Set<UserRole>();
          const mutate = await navTabs.canMutateTab(u, tab, roles);
          // Pre-hotfix code had no delete gate: delete was allowed exactly where mutate was. Must still hold.
          assert.equal(await navTabs.canDeleteTab(u, tab, roles), mutate, `${g.key}/${tab} delete == mutate`);
          assert.equal(mutate, legacyMode === "write", `${g.key}/${tab} mutate unchanged`);
        }
        await clearGrant(A, g.key);
      }
    });

    it("a clinic admin cannot change another organization's user (tenant isolation)", async () => {
      await assert.rejects(
        () => userNav.setForUser(A.tenantId, B.users.receptionist!.userId, ["operations"], A.users.groupAdmin!, undefined, { operations: "view" }),
        (e: unknown) => notFound(e) || forbidden(e),
      );
    });
  });

  describe("fix 3: organization audit list", () => {
    it("shows the delete and the permission change with actor name and role, outcome, and masked changes; filters work", async () => {
      const id = await makeOperation(A);
      await ops.remove(A.users.supervisor!, id);
      await userNav.setForUser(A.tenantId, A.users.doctor!.userId, ["operations", "profile"], A.users.groupAdmin!, undefined, {
        operations: "view",
      });

      const all = (await admin.auditLogs(A.tenantId, "1", "50", undefined, A.users.groupAdmin!)) as {
        items: Array<Record<string, unknown> & { changes: Array<{ field: string }> }>;
      };
      const del = all.items.find((r) => r.action === "DELETE_OPERATION" && r.resourceId === id);
      assert.ok(del, "delete appears in the org audit");
      assert.equal(del!.actorDisplayName, "HF supervisor");
      assert.equal(del!.actorRole, UserRole.GROUP_SUPERVISOR);
      assert.equal(del!.outcome, "SUCCESS");
      assert.ok(del!.changes.some((c) => c.field === "status"));
      assert.ok(!JSON.stringify(del).includes("diabetic"));
      const perm = all.items.find((r) => r.action === "USER_ACCESS_LEVELS_CHANGED" && r.resourceId === A.users.doctor!.userId);
      assert.ok(perm, "permission change appears in the org audit");
      assert.ok(perm!.changes.some((c) => c.field === "accessLevels"));

      const onlyDeletes = (await admin.auditLogs(A.tenantId, "1", "50", undefined, A.users.groupAdmin!, { actionType: "delete" })) as {
        items: Array<{ action: string }>;
      };
      assert.ok(onlyDeletes.items.length >= 1 && onlyDeletes.items.every((r) => r.action.includes("DELETE")));
      const bySupervisor = (await admin.auditLogs(A.tenantId, "1", "50", undefined, A.users.groupAdmin!, {
        actorId: A.users.supervisor!.userId,
      })) as { items: Array<{ actorId: string }> };
      assert.ok(bySupervisor.items.every((r) => r.actorId === A.users.supervisor!.userId));
      const perms = (await admin.auditLogs(A.tenantId, "1", "50", undefined, A.users.groupAdmin!, { actionType: "permission" })) as {
        items: Array<{ action: string }>;
      };
      assert.ok(perms.items.some((r) => r.action === "USER_ACCESS_LEVELS_CHANGED"));

      const actors = await admin.auditLogActors(A.tenantId, A.users.groupAdmin!);
      assert.ok(actors.some((a) => a.id === A.users.supervisor!.userId));
    });

    it("organization B never sees A's audit rows; a supervisor or doctor cannot list the audit", async () => {
      const b = (await admin.auditLogs(B.tenantId, "1", "100", undefined, B.users.groupAdmin!)) as { items: Array<{ resourceId: string | null }> };
      const aIds = new Set((await prisma.auditLog.findMany({ where: { tenantId: A.tenantId }, select: { id: true } })).map((r) => r.id));
      assert.ok(b.items.every((r) => !aIds.has((r as unknown as { id: string }).id)));
      await assert.rejects(() => admin.auditLogs(A.tenantId, "1", "10", undefined, A.users.supervisor!), forbidden);
      await assert.rejects(() => admin.auditLogs(A.tenantId, "1", "10", undefined, A.users.doctor!), forbidden);
    });

    it("a clinic admin's search stays inside their clinic scope (search used to drop the scope)", async () => {
      const id = await makeOperation(A); // clinic 1, outside the clinic admin's scope (clinic 2)
      await ops.remove(A.users.groupAdmin!, id);
      const res = (await admin.auditLogs(A.tenantId, "1", "100", "DELETE_OPERATION", A.users.clinicAdmin!)) as {
        items: Array<{ clinicId: string | null }>;
      };
      assert.ok(
        res.items.every((r) => r.clinicId === null || r.clinicId === A.otherClinicId),
        "clinic admin must not see clinic-1 rows through search",
      );
    });
  });
});
