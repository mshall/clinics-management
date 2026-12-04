/**
 * CM05 one-off backfill of signed visit notes (v1, CAPTURED_AT_MIGRATION). Usage:
 *   npx tsx scripts/note-snapshot-backfill.ts --dry-run     counts the signed notes that have no snapshot yet (no writes)
 *   npx tsx scripts/note-snapshot-backfill.ts               writes the missing v1 snapshots (idempotent; safe to run again)
 * Writes only EncounterNoteSnapshot; never changes an encounter. Prints counts only (no identifiers, no clinical text). Exit 0 ok, 2 error.
 */
import { backfillNoteSnapshots } from "../src/encounters/note-snapshot-backfill";
import { createPrismaClient } from "../src/prisma/create-prisma-client";

async function main() {
  const prisma = createPrismaClient();
  try {
    const r = await backfillNoteSnapshots(prisma, { dryRun: process.argv.includes("--dry-run") });
    console.log(JSON.stringify(r));
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => {
  console.error(`note snapshot backfill failed: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
  process.exit(2);
});
