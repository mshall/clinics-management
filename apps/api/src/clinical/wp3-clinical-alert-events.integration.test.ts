// WP3 scenarios 2, 3, 24 on a real database (private DB). Flag set in-process for this file only. SYNTHETIC data.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { PatientAllergyCode } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import { RxSafetyCheckService } from "./rx-safety-check.service";
import { DrugCatalogueReconciliationService } from "./drug-catalogue-reconciliation.service";

const prisma = createPrismaClient();
const suffix = `wp3-${Date.now()}`;

describe("WP3 alert events and overrides", () => {
  let tenantId: string; let patientId: string; let marketId: string; let versionId: string;
  const svc = new RxSafetyCheckService(prisma as unknown as PrismaService);
  const ids: string[] = [];

  before(async () => {
    process.env.CLINICAL_SAFETY_V2_ENABLED = "true";
    await prisma.$connect();
    const market = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    marketId = market.id;
    tenantId = (await prisma.tenant.create({ data: { name: `WP3 ${suffix}`, marketId, deploymentCell: "frankfurt", baseCurrency: "EGP" } })).id;
    patientId = (await prisma.patient.create({ data: { tenantId, mrn: `WP3-${Date.now()}`, firstNameEn: "Wp", lastNameEn: "Three", gender: "UNKNOWN", phone: "+201000000303" } })).id;
    await prisma.patientAllergy.create({ data: { tenantId, patientId, code: PatientAllergyCode.AMOXICILLIN } });
    versionId = (await prisma.drugDatasetVersion.create({ data: { marketId, versionLabel: suffix, sourceName: "synthetic", sourceReliability: "SYNTHETIC", isActive: false } })).id;
    const ing = await prisma.activeIngredient.upsert({ where: { nameEn: "amoxicillin" }, create: { nameEn: "amoxicillin" }, update: {} });
    const mk = async (brand: string, extra: object) => {
      const p = await prisma.drugProduct.create({ data: { marketId, datasetVersionId: versionId, brandNameEn: `${brand}-${suffix}`, form: "tab", registrationNo: `${brand}-${suffix}`, isActive: true, ...extra } });
      await prisma.drugProductIngredient.create({ data: { productId: p.id, ingredientId: ing.id } });
      ids.push(p.id);
      return p;
    };
    (globalThis as Record<string, unknown>).wp3 = {
      ordinary: await mk("Ord", { medicationClass: "PRESCRIPTION_ONLY" }),
      noClass: await mk("NoClass", {}),
      controlled: await mk("Ctl", { controlledSchedule: "II", medicationClass: "NARCOTIC" }),
      recalled: await mk("Rec", { medicationClass: "PRESCRIPTION_ONLY", recalledAt: new Date(), recallReason: "synthetic batch" }),
    };
  });
  after(async () => {
    delete process.env.CLINICAL_SAFETY_V2_ENABLED;
    await prisma.clinicalAlertEvent.deleteMany({ where: { tenantId } }).catch(() => undefined);
    await prisma.drugProduct.deleteMany({ where: { datasetVersionId: versionId } }).catch(() => undefined);
    await prisma.drugDatasetVersion.delete({ where: { id: versionId } }).catch(() => undefined);
    await prisma.patientAllergy.deleteMany({ where: { patientId } }).catch(() => undefined);
    await prisma.patient.delete({ where: { id: patientId } }).catch(() => undefined);
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });
  const g = () => (globalThis as unknown as { wp3: Record<string, { id: string; brandNameEn: string }> }).wp3;

  it("scenario 2: an allergy alert is persisted with source, KB version, severity and trigger; UNKNOWN is not clear", async () => {
    const items = [{ drugName: g().ordinary!.brandNameEn, drugProductId: g().ordinary!.id }, { drugName: "free text drug" }];
    const r = await svc.checkRx(tenantId, patientId, items);
    assert.equal(r.outcome, "UNKNOWN");
    const events = await svc.recordAlerts(tenantId, patientId, { encounterId: "enc-wp3" }, items, r.alerts);
    assert.ok(events.length >= 2);
    const rows = await prisma.clinicalAlertEvent.findMany({ where: { tenantId } });
    const allergy = rows.find((x) => x.alertType === "ALLERGY")!;
    assert.deepEqual([allergy.severity, allergy.mode, allergy.knowledgeSourceId, allergy.ruleSetReviewStatus, allergy.resolutionStatus], ["CRITICAL", "SOFT_ALERT", "clinic-default-catalog-synthetic", "UNREVIEWED", "OPEN"]);
    assert.ok(rows.some((x) => x.alertType === "DATA_UNAVAILABLE" && x.severity === "MODERATE"));
  });

  it("scenario 3: a physician overrides an eligible alert with justification; evidence and resolution captured; others refused", async () => {
    const items = [{ drugName: g().ordinary!.brandNameEn, drugProductId: g().ordinary!.id }];
    const r = await svc.checkRx(tenantId, patientId, items);
    const [ev] = await svc.recordAlerts(tenantId, patientId, { encounterId: "enc-wp3b" }, items, r.alerts.filter((a) => a.kind === "allergy"));
    await assert.rejects(svc.recordResponse(tenantId, ev!.id, { id: "n1", role: "NURSE" }, "OVERRIDE", "nurse says it is fine, long text"), /prescriber/);
    await assert.rejects(svc.recordResponse(tenantId, ev!.id, { id: "d1", role: "PHYSICIAN" }, "OVERRIDE", "short"), /justification/);
    const o = await svc.recordResponse(tenantId, ev!.id, { id: "d1", role: "PHYSICIAN" }, "OVERRIDE", "benefit outweighs risk; monitored");
    assert.equal(o.resolutionStatus, "OVERRIDDEN");
    assert.equal((await prisma.clinicalAlertEvent.findUniqueOrThrow({ where: { id: ev!.id } })).resolutionStatus, "OVERRIDDEN");
  });

  it("scenario 24: controlled and recalled products are non-overridable hard stops; no class on record is UNKNOWN", async () => {
    for (const key of ["controlled", "recalled"]) {
      const p = g()[key]!;
      const items = [{ drugName: p.brandNameEn, drugProductId: p.id }];
      const r = await svc.checkRx(tenantId, patientId, items);
      assert.equal(r.outcome, "BLOCKED", key);
      const hard = r.alerts.filter((a) => a.hardStop);
      assert.ok(hard.length >= 1);
      const evs = await svc.recordAlerts(tenantId, patientId, { encounterId: `enc-${key}` }, items, hard);
      await assert.rejects(svc.recordResponse(tenantId, evs[0]!.id, { id: "d1", role: "PHYSICIAN" }, "OVERRIDE", "I really want this one, long text"), /regulatory|hard stop/);
    }
    const nc = g().noClass!;
    const r = await svc.checkRx(tenantId, patientId, [{ drugName: nc.brandNameEn, drugProductId: nc.id }]);
    assert.ok(r.alerts.some((a) => a.kind === "unavailable" && /not recorded/.test(a.messageEn)));
  });

  it("flag off: nothing is recorded and no hard stops are produced", async () => {
    delete process.env.CLINICAL_SAFETY_V2_ENABLED;
    const p = g().controlled!;
    const items = [{ drugName: p.brandNameEn, drugProductId: p.id }];
    const r = await svc.checkRx(tenantId, patientId, items);
    assert.ok(!r.alerts.some((a) => a.hardStop));
    assert.deepEqual(await svc.recordAlerts(tenantId, patientId, { encounterId: "x" }, items, r.alerts), []);
    process.env.CLINICAL_SAFETY_V2_ENABLED = "true";
  });

  it("reconciliation applies a recall to the active catalogue", async () => {
    await prisma.drugDatasetVersion.update({ where: { id: versionId }, data: { isActive: true } });
    const rec = new DrugCatalogueReconciliationService(prisma as unknown as PrismaService);
    const no = g().ordinary!.brandNameEn;
    const plan = await rec.reconcile(marketId, [{ registrationNo: no, status: "RECALLED", reason: "synthetic" }]);
    assert.equal(plan.recall.length, 1);
    assert.ok((await prisma.drugProduct.findUniqueOrThrow({ where: { id: g().ordinary!.id } })).recalledAt);
    await prisma.drugDatasetVersion.update({ where: { id: versionId }, data: { isActive: false } });
  });
});
