/**
 * E16 safety P0 (Clinic): a controlled medicine can never be signed into an electronic prescription. Not configurable, not behind ERX_TRUST_ENFORCE.
 * Two classification sources, either one blocks: (a) the catalogue product carries a controlled schedule; (b) the market pack lists the ingredient/name
 * in `clinicalConfig.erxControlledIngredients` (a deny list: it can only add to the block, never allow). Unclassified free text is not controlled by
 * assumption; the Pharmacy re-checks at intake and dispense with its own catalogue (see kiorly-pharmacy test e16-controlled-erx).
 * Real Postgres, real EncountersService.finalize, fresh clinician and patient in the seeded synthetic tenant.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ConflictException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { EncountersService } from "../encounters/encounters.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { DrugCatalogService } from "./drug-catalog.service";
import { RxSafetyCheckService } from "./rx-safety-check.service";

const stamp = Date.now();
const prisma = createPrismaClient();
const svc = prisma as unknown as PrismaService;
const audit = new AuditService(svc);
const encounters = () => new EncountersService(svc, {} as never, {} as never, {} as never, new DrugCatalogService(svc), new RxSafetyCheckService(svc), audit, { put: async () => undefined, deleteObject: async () => undefined } as never, {} as never, { shareAfterSignOff: async () => null } as never, { emitStatusChange: async () => undefined } as never, { enqueueProcessDocument: async () => undefined } as never);
const isControlled = (e: unknown) => e instanceof ConflictException && JSON.stringify((e as ConflictException).getResponse()).includes("CONTROLLED_NOT_PERMITTED");

describe("E16 controlled medicines are never signed into an eRx (Clinic)", () => {
  let tenantId = "", clinicId = "", marketId = "", docId = "", patientId = "", origConfig: unknown;
  let doc: JwtUser;
  const created: string[] = [];
  let productId = "", versionId = "";

  const visit = async (meds: Array<Record<string, unknown>>) => {
    const enc = await prisma.encounter.create({ data: { tenantId, clinicId, patientId, clinicianId: docId, visitType: "Office visit", medications: { create: meds.map((m) => ({ tenantId, dosage: "1 tab", frequency: "TID", duration: "5 days", ...m })) } } as never });
    created.push(enc.id);
    return enc.id;
  };
  const snapshots = (id: string) => prisma.prescriptionSnapshot.count({ where: { encounterId: id } });

  before(async () => {
    await prisma.$connect();
    delete process.env.ERX_TRUST_ENFORCE;
    const clinic = await prisma.clinic.findFirstOrThrow({ orderBy: { createdAt: "asc" }, include: { tenant: { include: { market: true } } } });
    tenantId = clinic.tenantId; clinicId = clinic.id; marketId = clinic.tenant.marketId!; origConfig = clinic.tenant.market!.clinicalConfig;
    const u = await prisma.user.create({ data: { tenantId, email: `e16ctl-${stamp}@example.test`, passwordHash: "x", displayName: "Dr Controlled", role: UserRole.PHYSICIAN, profession: "PHYSICIAN" } });
    docId = u.id; doc = { userId: u.id, tenantId, role: u.role, email: u.email } as JwtUser;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `E16C-${stamp}`, firstNameEn: "Ctl", lastNameEn: "Check", gender: "UNKNOWN", phone: "+201055516001" } })).id;
    versionId = (await prisma.drugDatasetVersion.create({ data: { marketId, versionLabel: `e16-${stamp}`, sourceName: "e16 synthetic", isActive: false } })).id;
    productId = (await prisma.drugProduct.create({ data: { marketId, datasetVersionId: versionId, brandNameEn: `CtlBrand ${stamp}`, form: "tablet", strength: "10 mg", isActive: true, controlledSchedule: "II" } as never })).id;
  });
  after(async () => {
    await prisma.market.update({ where: { id: marketId }, data: { clinicalConfig: origConfig as never } }).catch(() => undefined);
    await prisma.encounter.deleteMany({ where: { id: { in: created } } }).catch(() => undefined);
    await prisma.drugProduct.deleteMany({ where: { datasetVersionId: versionId } }).catch(() => undefined);
    await prisma.drugDatasetVersion.delete({ where: { id: versionId } }).catch(() => undefined);
    await prisma.patient.delete({ where: { id: patientId } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: docId } }).catch(() => undefined);
    await prisma.user.delete({ where: { id: docId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it("a catalogue product with a controlled schedule cannot be signed; nothing is issued", async () => {
    const id = await visit([{ drugName: `CtlBrand ${stamp}`, drugProductId: productId }]);
    await assert.rejects(() => encounters().finalize(tenantId, doc, id), isControlled);
    assert.equal(await snapshots(id), 0);
    assert.equal((await prisma.encounter.findUniqueOrThrow({ where: { id } })).signedAt, null);
  });

  it("one controlled line among ordinary ones blocks the whole prescription", async () => {
    const id = await visit([{ drugName: "Panadol 500mg" }, { drugName: `CtlBrand ${stamp}`, drugProductId: productId }]);
    await assert.rejects(() => encounters().finalize(tenantId, doc, id), isControlled);
    assert.equal(await snapshots(id), 0);
  });

  it("a name on the market pack deny list blocks a free-text line (case-insensitive), and the list can never allow anything", async () => {
    await prisma.market.update({ where: { id: marketId }, data: { clinicalConfig: { ...(origConfig as object), erxControlledIngredients: ["Zorbitol", "  "] } as never } });
    const id = await visit([{ drugName: "zorbitol 5 mg tablets" }]);
    await assert.rejects(() => encounters().finalize(tenantId, doc, id), isControlled);
    const ok = await visit([{ drugName: "Panadol 500mg" }]);
    await encounters().finalize(tenantId, doc, ok);
    assert.equal(await snapshots(ok), 1, "an unrelated medicine is still issued");
  });

  it("with no controlled data anywhere, ordinary prescribing is unchanged", async () => {
    await prisma.market.update({ where: { id: marketId }, data: { clinicalConfig: origConfig as never } });
    const id = await visit([{ drugName: "Panadol 500mg" }]);
    await encounters().finalize(tenantId, doc, id);
    assert.equal(await snapshots(id), 1);
  });
});
