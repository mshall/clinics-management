/**
 * CM05 on a real database (own organisation): signing freezes v1 (SIGNED), amend + re-sign freezes v2 (RESIGNED) chained to v1, the history lists the
 * changes; the snapshot content cannot be updated (trigger); a tampered row reads as integrity failed; the backfill writes v1 CAPTURED_AT_MIGRATION for
 * signed notes without one, skips amended ones, never changes the encounter, and a second run writes nothing.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { EncounterStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { DrugCatalogService } from "../clinical/drug-catalog.service";
import { RxSafetyCheckService } from "../clinical/rx-safety-check.service";
import { bypassImmutable } from "../common/test-immutable-bypass.fixture";
import { buildWorld, cleanup, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { EncountersService } from "./encounters.service";
import { NoteHistoryService } from "./note-history.service";
import { backfillNoteSnapshots } from "./note-snapshot-backfill";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const encounters = new EncountersService(
  p, {} as never, {} as never, {} as never, new DrugCatalogService(p), new RxSafetyCheckService(p), new AuditService(p),
  { put: async () => undefined, deleteObject: async () => undefined } as never, {} as never, { shareAfterSignOff: async () => null } as never,
  { emitStatusChange: async () => undefined } as never, { enqueueProcessDocument: async () => undefined } as never,
);
const history = new NoteHistoryService(p);

describe("CM05 signed note versions", () => {
  let w: World;
  const draft = (over: Record<string, unknown> = {}) =>
    prisma.encounter.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, visitType: "CONSULTATION", chiefComplaint: "Cough", subjective: "Three days", assessment: "Viral URTI", plan: "Fluids", noMedications: true, ...over } });
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}ns`);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("sign writes v1, amend + re-sign writes v2 chained to v1; the history shows what changed; the content cannot be updated", async () => {
    const enc = await draft();
    await prisma.diagnosis.create({ data: { tenantId: w.tenantId, encounterId: enc.id, icd10Code: "J06.9", descriptionEn: "URTI", isPrimary: true } });
    await encounters.finalize(w.tenantId, w.clinician.jwt, enc.id);
    let h = await history.list(w.tenantId, enc.id);
    assert.deepEqual(h.versions.map((v) => [v.version, v.provenance, v.integrityOk]), [[1, "SIGNED", true]]);
    assert.equal(h.historyViewEnabled, false, "the view stays dark until NOTE_HISTORY_VIEW=1 after the backfill");

    await encounters.amend(w.tenantId, w.clinician.jwt, enc.id, "Correct the assessment");
    await prisma.encounter.update({ where: { id: enc.id }, data: { assessment: "Acute bronchitis" } });
    await encounters.finalize(w.tenantId, w.clinician.jwt, enc.id);
    h = await history.list(w.tenantId, enc.id);
    assert.deepEqual(h.versions.map((v) => [v.version, v.provenance, v.integrityOk]), [[1, "SIGNED", true], [2, "RESIGNED", true]]);
    assert.deepEqual(h.versions[1]!.changes, [{ field: "note.assessment", before: "Viral URTI", after: "Acute bronchitis" }]);
    const v1 = await history.get(w.tenantId, enc.id, 1);
    assert.equal(v1.content.note.assessment, "Viral URTI", "v1 keeps the text as first signed");
    assert.equal(v1.content.diagnoses[0]!.icd10Code, "J06.9");

    const row = await prisma.encounterNoteSnapshot.findFirstOrThrow({ where: { encounterId: enc.id, version: 1 } });
    await assert.rejects(prisma.encounterNoteSnapshot.update({ where: { id: row.id }, data: { canonicalJson: row.canonicalJson.replace("Viral", "Other") } }), /immutable/);
    await assert.rejects(prisma.encounterNoteSnapshot.update({ where: { id: row.id }, data: { provenance: "SIGNED_LATER" } }), /immutable/);
  });

  it("a row changed behind the trigger reads as integrity failed, and so does the next version's chain", async () => {
    const enc = await draft({ assessment: "Gastritis" });
    await encounters.finalize(w.tenantId, w.clinician.jwt, enc.id);
    await encounters.amend(w.tenantId, w.clinician.jwt, enc.id, "Add plan detail");
    await encounters.finalize(w.tenantId, w.clinician.jwt, enc.id);
    const v1 = await prisma.encounterNoteSnapshot.findFirstOrThrow({ where: { encounterId: enc.id, version: 1 } });
    await bypassImmutable(prisma, (tx) => tx.encounterNoteSnapshot.update({ where: { id: v1.id }, data: { canonicalJson: v1.canonicalJson.replace("Gastritis", "Ulcer") } }));
    const h = await history.list(w.tenantId, enc.id);
    assert.deepEqual(h.versions.map((v) => v.integrityOk), [false, true]);
    await bypassImmutable(prisma, (tx) => tx.encounterNoteSnapshot.update({ where: { id: v1.id }, data: { canonicalJson: v1.canonicalJson, digestSha256: "0".repeat(64) } }));
    assert.deepEqual((await history.list(w.tenantId, enc.id)).versions.map((v) => v.integrityOk), [false, false], "v2 no longer links to v1's digest");
  });

  it("backfill: v1 CAPTURED_AT_MIGRATION for signed notes without one, amended ones skipped, encounters unchanged, idempotent", async () => {
    const signedAt = new Date("2026-06-01T10:00:00Z");
    const old = await draft({ status: EncounterStatus.FINALIZED, finalizedAt: signedAt, signedAt, signedByUserId: w.clinician.row.id, subjective: "Old note" });
    const amended = await draft({ status: EncounterStatus.AMENDED, finalizedAt: signedAt, signedAt });
    const before = await prisma.encounter.findUniqueOrThrow({ where: { id: old.id } });
    const dry = await backfillNoteSnapshots(prisma, { tenantId: w.tenantId, dryRun: true });
    assert.deepEqual(dry, { candidates: 1, written: 0, skipped: 0, dryRun: true });
    assert.equal(await prisma.encounterNoteSnapshot.count({ where: { encounterId: old.id } }), 0, "dry run writes nothing");
    const r = await backfillNoteSnapshots(prisma, { tenantId: w.tenantId, batchSize: 1 });
    assert.deepEqual([r.candidates, r.written], [1, 1]);
    const h = await history.list(w.tenantId, old.id);
    assert.deepEqual(h.versions.map((v) => [v.version, v.provenance, v.signedAt, v.integrityOk]), [[1, "CAPTURED_AT_MIGRATION", signedAt.toISOString(), true]]);
    assert.equal(await prisma.encounterNoteSnapshot.count({ where: { encounterId: amended.id } }), 0, "an amended note is left for its re-sign");
    assert.deepEqual(await prisma.encounter.findUniqueOrThrow({ where: { id: old.id } }), before, "the encounter itself is not changed");
    assert.deepEqual(await backfillNoteSnapshots(prisma, { tenantId: w.tenantId }), { candidates: 0, written: 0, skipped: 0, dryRun: false });
  });
});
