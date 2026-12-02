import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { HomeVisitGeocodeService } from "./home-visit-geocode.service";
import { ClinicProviderHost } from "./provider-host.service";

/** Maps (home visits) geocode through the shared maps port, FIXTURE_TESTED only. */
const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const svc = new HomeVisitGeocodeService(new ClinicProviderHost(p));
const org = `maps-${Date.now()}`;
const addr = { governorate: "Cairo", district: "Maadi", street: "Road 9" };

describe("home-visit geocode via the provider host", () => {
  before(async () => { await prisma.$connect(); });
  after(async () => { delete process.env.PROVIDER_MAPS_ENABLED; await prisma.$disconnect(); });
  it("flag OFF: null, nothing recorded", async () => {
    delete process.env.PROVIDER_MAPS_ENABLED;
    assert.equal(await svc.geocode(org, addr), null);
    assert.equal(Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>("select count(*) n from provider_audit where org_id=$1", org))[0].n), 0);
  });
  it("flag ON: a SIMULATED answer, audited without the address", async () => {
    process.env.PROVIDER_MAPS_ENABLED = "true";
    const r = await svc.geocode(org, addr);
    assert.ok(r);
    assert.equal(r!.provenance, "SIMULATED");
    const rows = JSON.stringify(await prisma.$queryRawUnsafe("select * from provider_audit where org_id=$1", org), (_k, v) => (typeof v === "bigint" ? String(v) : v));
    assert.ok(rows.includes("geocode"));
    assert.ok(!rows.includes("Maadi") && !rows.includes("Road 9"));
  });
  it("a provider failure returns null, never throws", async () => {
    process.env.PROVIDER_MAPS_ENABLED = "true";
    const broken = new HomeVisitGeocodeService({ enabled: () => true, host: { call: async () => { throw new Error("down"); } } } as unknown as ClinicProviderHost);
    assert.equal(await broken.geocode(org, addr), null);
  });
});
