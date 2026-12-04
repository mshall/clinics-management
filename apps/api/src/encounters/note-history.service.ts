import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { diffNotes, noteIntegrityOk, type NoteFieldChange, type NoteSnapshotContent } from "./note-snapshot";

/** CM05: the history view is shown only once switched on after the backfill (ship dark, then show): NOTE_HISTORY_VIEW=1 on the API. */
export const noteHistoryViewEnabled = () => process.env.NOTE_HISTORY_VIEW === "1";

export type NoteVersionSummary = {
  version: number;
  provenance: string;
  signedAt: string;
  signedByName: string | null;
  digestSha256: string;
  /** the stored text still hashes to its digest, and the chain link matches the previous version */
  integrityOk: boolean;
  changes: NoteFieldChange[];
};

/** CM05: read-only version history of a signed visit note. The caller has already checked that the viewer may see the encounter. */
@Injectable()
export class NoteHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(tenantId: string, encounterId: string): Promise<{ historyViewEnabled: boolean; versions: NoteVersionSummary[] }> {
    const rows = await this.prisma.encounterNoteSnapshot.findMany({ where: { tenantId, encounterId }, orderBy: { version: "asc" } });
    let prev: { content: NoteSnapshotContent; digest: string } | null = null;
    const versions: NoteVersionSummary[] = [];
    for (const r of rows) {
      const content = JSON.parse(r.canonicalJson) as NoteSnapshotContent;
      const chainOk = content.previousDigest === (prev?.digest ?? null) && content.version === r.version;
      versions.push({
        version: r.version,
        provenance: r.provenance,
        signedAt: r.signedAt.toISOString(),
        signedByName: content.signedBy?.displayName ?? null,
        digestSha256: r.digestSha256,
        integrityOk: noteIntegrityOk(r) && chainOk,
        changes: diffNotes(prev?.content ?? null, content),
      });
      prev = { content, digest: r.digestSha256 };
    }
    return { historyViewEnabled: noteHistoryViewEnabled(), versions };
  }

  async get(tenantId: string, encounterId: string, version: number) {
    const r = await this.prisma.encounterNoteSnapshot.findFirst({ where: { tenantId, encounterId, version } });
    if (!r) throw new NotFoundException("Note version not found");
    return { version: r.version, provenance: r.provenance, digestSha256: r.digestSha256, integrityOk: noteIntegrityOk(r), content: JSON.parse(r.canonicalJson) as NoteSnapshotContent };
  }
}
