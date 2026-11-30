import { decryptJson, encryptJson, newDraftKey } from "./draft-crypto";
import type { DraftBackend, DraftRecord, DraftState } from "./draft-backend";

export const DRAFT_TTL_MS = 24 * 3_600_000;

export type ReviewCandidate = { patientId: string; mrn: string; fullNameEn: string; fullNameAr: string | null; birthYear: number | null; outcome: string; score: number; nationalIdMasked: string | null; phoneMasked: string | null };
/** Everything personal about a draft. Only ever stored encrypted. */
export type DraftPayload = {
  patient: Record<string, unknown>;
  /** One per draft: the server creates the patient at most once for it. */
  idempotencyKey: string;
  label: string;
  review?: { reason: string; candidates: ReviewCandidate[] };
  registerAsNew?: boolean;
  lastError?: string;
};
export type DraftView = { id: string; createdAt: number; expiresAt: number; state: DraftState; attempts: number; reason?: string; payload: DraftPayload };

export const newDraftId = (): string => {
  const c = globalThis.crypto;
  return `draft_${c?.randomUUID ? c.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`}`;
};

/** Offline drafts of ONE user. Time and crypto are injected so the whole thing is testable without a browser. */
export class DraftService {
  constructor(
    private readonly backend: DraftBackend,
    private readonly subtle: SubtleCrypto,
    private readonly userId: string,
    private readonly now: () => number = Date.now,
  ) {}

  private async key(): Promise<CryptoKey> {
    const have = await this.backend.getKey(this.userId);
    if (have) return have;
    const k = await newDraftKey(this.subtle);
    await this.backend.putKey(this.userId, k);
    return k;
  }

  async create(payload: DraftPayload, id: string = newDraftId()): Promise<string> {
    const key = await this.key();
    const at = this.now();
    await this.backend.put({ id, userId: this.userId, createdAt: at, expiresAt: at + DRAFT_TTL_MS, state: "pending", attempts: 0, blob: await encryptJson(this.subtle, key, payload) });
    return id;
  }

  /** Decrypted drafts, oldest first. Expired and unreadable records are removed on the way. */
  async list(): Promise<DraftView[]> {
    const key = await this.backend.getKey(this.userId);
    const out: DraftView[] = [];
    for (const r of await this.backend.list(this.userId)) {
      if (r.expiresAt <= this.now() || !key) { await this.backend.delete(r.id); continue; }
      const payload = await decryptJson<DraftPayload>(this.subtle, key, r.blob);
      if (!payload) { await this.backend.delete(r.id); continue; }
      out.push({ id: r.id, createdAt: r.createdAt, expiresAt: r.expiresAt, state: r.state, attempts: r.attempts, reason: r.reason, payload });
    }
    return out;
  }

  async update(id: string, patch: { state?: DraftState; attempts?: number; reason?: string | null; payload?: Partial<DraftPayload> | ((p: DraftPayload) => DraftPayload) }): Promise<void> {
    const key = await this.backend.getKey(this.userId);
    const rec = (await this.backend.list(this.userId)).find((r) => r.id === id);
    if (!rec || !key) return;
    const next: DraftRecord = { ...rec };
    if (patch.state) next.state = patch.state;
    if (patch.attempts !== undefined) next.attempts = patch.attempts;
    if (patch.reason !== undefined) next.reason = patch.reason ?? undefined;
    if (patch.payload) {
      const cur = await decryptJson<DraftPayload>(this.subtle, key, rec.blob);
      if (cur) next.blob = await encryptJson(this.subtle, key, typeof patch.payload === "function" ? patch.payload(cur) : { ...cur, ...patch.payload });
    }
    await this.backend.put(next);
  }

  remove(id: string): Promise<void> { return this.backend.delete(id); }
}
