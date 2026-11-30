import type { DraftService, DraftView, ReviewCandidate } from "./draft-service";

export type SyncResponse =
  | { status: "CREATED" | "REPLAYED"; patientId: string; mrn: string }
  | { status: "NEEDS_REVIEW"; reason: string; code?: string; candidates: ReviewCandidate[] };

/** How the transport failed: `network` = no answer (offline, DNS, timeout) -> try again later; `auth` = 401/403 -> keep, the user signs in again; `rejected` = the server refused this draft (4xx other than auth); `server` = 5xx. */
export class SyncTransportError extends Error {
  constructor(readonly kind: "network" | "auth" | "rejected" | "server", message: string, readonly code?: string) { super(message); }
}

export type DraftChipState = { kind: "hidden" } | { kind: "offline"; pending: number } | { kind: "syncing"; pending: number } | { kind: "conflict"; count: number } | { kind: "pending"; count: number };

/** One chip for the whole queue: conflicts first (a person must act), then syncing, then offline, then pending. Hidden when there is nothing to say. */
export function chipState(i: { online: boolean; syncing: boolean; drafts: Array<Pick<DraftView, "state">> }): DraftChipState {
  const review = i.drafts.filter((d) => d.state === "needs_review" || d.state === "failed").length;
  const pending = i.drafts.filter((d) => d.state === "pending" || d.state === "syncing").length;
  if (review > 0) return { kind: "conflict", count: review };
  if (i.syncing && pending > 0) return { kind: "syncing", pending };
  if (!i.online) return { kind: "offline", pending };
  if (pending > 0) return { kind: "pending", count: pending };
  return { kind: "hidden" };
}

export type SyncSummary = { synced: number; needsReview: number; failed: number; stoppedOffline: boolean };

/**
 * Sends every `pending` draft, oldest first, one at a time. The Idempotency-Key of a draft never changes, so a retry after a lost answer creates nothing twice.
 * A possible match or conflict is NEVER resolved here: the draft moves to `needs_review` for a person. A network failure stops the run (the rest wait).
 */
export async function syncDrafts(service: DraftService, post: (d: DraftView) => Promise<SyncResponse>, isCancelled: () => boolean = () => false): Promise<SyncSummary> {
  const out: SyncSummary = { synced: 0, needsReview: 0, failed: 0, stoppedOffline: false };
  for (const d of await service.list()) {
    if (isCancelled()) break;
    if (d.state !== "pending") continue;
    await service.update(d.id, { state: "syncing", attempts: d.attempts + 1 });
    try {
      const r = await post(d);
      if (r.status === "NEEDS_REVIEW") {
        await service.update(d.id, { state: "needs_review", reason: r.reason, payload: { review: { reason: r.reason, candidates: r.candidates }, registerAsNew: false } });
        out.needsReview += 1;
      } else {
        await service.remove(d.id);
        out.synced += 1;
      }
    } catch (e) {
      const kind = e instanceof SyncTransportError ? e.kind : "network";
      if (kind === "rejected") {
        await service.update(d.id, { state: "failed", reason: e instanceof SyncTransportError ? e.code ?? "REJECTED" : "REJECTED", payload: { lastError: e instanceof Error ? e.message.slice(0, 200) : "rejected" } });
        out.failed += 1;
      } else {
        await service.update(d.id, { state: "pending" });
        if (kind === "network") { out.stoppedOffline = true; break; }
        if (kind === "auth") break;
      }
    }
  }
  return out;
}

/** "Register as new anyway": the person looked at the possible matches and says it is a different human. The draft goes back to the queue with that decision; the server still runs every normal check. */
export async function markRegisterAsNew(service: DraftService, id: string): Promise<void> {
  await service.update(id, { state: "pending", reason: null, payload: (p) => ({ ...p, registerAsNew: true, review: undefined }) });
}
