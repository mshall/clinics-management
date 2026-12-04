import { EncounterStatus, type PrismaClient } from "@prisma/client";
import { NOTE_PROVENANCE, writeNoteSnapshot } from "./note-snapshot";

export type BackfillResult = { candidates: number; written: number; skipped: number; dryRun: boolean };

/**
 * CM05 one-off backfill: every FINALIZED encounter without a note snapshot gets v1, labelled CAPTURED_AT_MIGRATION, with the signing time and signer it
 * already records. Reads the encounters and writes only EncounterNoteSnapshot (never the clinical rows). Idempotent: an encounter that has a snapshot, or
 * that was amended or re-signed meanwhile, is skipped (checked again under the row lock). AMENDED encounters are left out on purpose: they are being
 * corrected, and their re-sign writes the version. Returns counts only (no identifiers).
 */
export async function backfillNoteSnapshots(prisma: PrismaClient, opts: { dryRun?: boolean; batchSize?: number; tenantId?: string } = {}): Promise<BackfillResult> {
  const batchSize = Math.max(1, Math.min(opts.batchSize ?? 200, 1000));
  const where = { status: EncounterStatus.FINALIZED, noteSnapshots: { none: {} }, ...(opts.tenantId ? { tenantId: opts.tenantId } : {}) };
  const candidates = await prisma.encounter.count({ where });
  if (opts.dryRun) return { candidates, written: 0, skipped: 0, dryRun: true };
  let written = 0, skipped = 0, cursor: string | undefined;
  for (;;) {
    const page = await prisma.encounter.findMany({ where, select: { id: true }, orderBy: { id: "asc" }, take: batchSize, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (!page.length) break;
    cursor = page[page.length - 1]!.id;
    for (const { id } of page) {
      const did = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Encounter" WHERE id = ${id} FOR UPDATE`;
        const e = await tx.encounter.findUnique({ where: { id }, select: { tenantId: true, status: true, signedAt: true, finalizedAt: true, updatedAt: true, signedByUserId: true, _count: { select: { noteSnapshots: true } } } });
        if (!e || e.status !== EncounterStatus.FINALIZED || e._count.noteSnapshots > 0) return false;
        await writeNoteSnapshot(tx, { tenantId: e.tenantId, encounterId: id, provenance: NOTE_PROVENANCE.CAPTURED_AT_MIGRATION, signedAt: e.signedAt ?? e.finalizedAt ?? e.updatedAt, signedByUserId: e.signedByUserId });
        return true;
      });
      if (did) written++;
      else skipped++;
    }
  }
  return { candidates, written, skipped, dryRun: false };
}
