/**
 * The test-only immutability bypass (common/test-immutable-bypass.fixture.ts) cannot be reached by production code or honoured by the live database:
 *  - it adds no trigger condition: the bypass is PostgreSQL's own `session_replication_role = replica`, which only a superuser (or a role explicitly
 *    granted it) may set; no migration mentions it and no shipped source runs it (the fixture file is excluded from the production build);
 *  - with the production migration set, an ordinary (non-superuser) role cannot set it, and an UPDATE on an immutable snapshot is still refused for it.
 * The staging sales-demo reset is the one shipped route that uses it, after its staging guard (refused in production).
 * The live API must therefore connect with an ordinary role (a superuser or the table owner can switch any trigger off anyway, bypass or not).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "../prisma/create-prisma-client";

const prisma = createPrismaClient();
const API = join(__dirname, "..", "..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const role = `kx_app_probe_${Date.now().toString(36)}`;

describe("immutability bypass is test-only", () => {
  before(async () => { await prisma.$connect(); });
  after(async () => {
    await prisma.$executeRawUnsafe(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("no migration and no shipped source sets session_replication_role or adds a bypass condition to a trigger", () => {
    for (const f of walk(join(API, "prisma", "migrations")).filter((p) => p.endsWith(".sql"))) {
      const sql = readFileSync(f, "utf8");
      assert.doesNotMatch(sql, /session_replication_role|current_setting\s*\(\s*'kx\./i, f);
    }
    const shipped = walk(join(API, "src")).filter((p) => p.endsWith(".ts") && !/\.(test|spec|fixture)\.ts$/.test(p));
    for (const f of shipped) {
      const s = readFileSync(f, "utf8");
      // the organisation SQL export only WRITES this line into the downloaded file (for an import elsewhere); nothing in the API executes it
      if (f.endsWith(join("admin", "data-explorer", "tenant-sql-export.ts"))) {
        assert.doesNotMatch(s, /\$(executeRaw|queryRaw)[A-Za-z]*\s*\(?[`"'][^`"']*session_replication_role/, f);
        continue;
      }
      // the staging sales-demo reset is the one shipped route: it must check the staging guard before it switches a transaction to replication mode
      if (f.endsWith(join("staging", "sales-demo-reset.ts"))) {
        const fn = s.slice(s.indexOf("async function purgeSalesDemoSignedSnapshots"));
        assert.ok(fn.indexOf("assertSalesDemoResetAllowed()") >= 0 && fn.indexOf("assertSalesDemoResetAllowed()") < fn.indexOf("session_replication_role"), "staging guard first");
        assert.doesNotMatch(s, /bypassImmutable|test-immutable-bypass/, f);
        continue;
      }
      assert.doesNotMatch(s, /session_replication_role|bypassImmutable|test-immutable-bypass/, f);
    }
    const build = JSON.parse(readFileSync(join(API, "tsconfig.build.json"), "utf8")) as { exclude: string[] };
    assert.ok(build.exclude.includes("**/*.fixture.ts"), "the fixture is excluded from the production build");
  });

  it("an ordinary database role cannot set the bypass, and an immutable snapshot stays immutable for it", async () => {
    const snap = await prisma.labOrderSnapshot.findFirst({ select: { id: true } });
    await prisma.$executeRawUnsafe(`CREATE ROLE ${role} NOSUPERUSER NOLOGIN`);
    await prisma.$executeRawUnsafe(`GRANT SELECT, UPDATE ON "LabOrderSnapshot" TO ${role}`);
    // as the ordinary role: setting the bypass is refused
    await assert.rejects(
      () => prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      }),
      /permission denied|must be superuser|session_replication_role/i,
    );
    // the production triggers fire in every ordinary session ('O' = origin/local; only a replica session skips them, which the role cannot become)
    const trig = await prisma.$queryRawUnsafe<{ tgname: string; tgenabled: string }[]>(`SELECT tgname, tgenabled::text FROM pg_trigger WHERE tgname IN ('LabOrderSnapshot_immutable', 'RadiologyReferralSnapshot_immutable')`);
    assert.equal(trig.length, 2, "both immutability triggers are installed by the production migrations");
    for (const t of trig) assert.ok(["O", "A"].includes(t.tgenabled), `${t.tgname} is enabled (${t.tgenabled})`);
    // nor can the ordinary role switch a trigger off for the table
    await assert.rejects(
      () => prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.$executeRawUnsafe(`ALTER TABLE "LabOrderSnapshot" DISABLE TRIGGER "LabOrderSnapshot_immutable"`);
      }),
      /must be owner|permission denied/i,
    );
    if (snap) {
      // and without it the trigger refuses the content change (production behaviour)
      await assert.rejects(
        () => prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
          await tx.$executeRawUnsafe(`UPDATE "LabOrderSnapshot" SET "canonicalJson" = "canonicalJson" || ' ' WHERE "id" = $1`, snap.id);
        }),
        /immutable/i,
      );
    }
  });
});
