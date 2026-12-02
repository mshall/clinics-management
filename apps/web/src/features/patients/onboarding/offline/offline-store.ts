import { useEffect, useSyncExternalStore } from "react";
import { apiUrl } from "@/lib/api-url";
import { useAuthStore } from "@/stores/auth-store";
import { defaultBackend, type DraftBackend } from "./draft-backend";
import { DraftService, newDraftId, type DraftView } from "./draft-service";
import { chipState, markRegisterAsNew, syncDrafts, SyncTransportError, type DraftChipState, type SyncResponse } from "./draft-sync";

/** Module level store of the offline queue (one per tab). Every network call is made with a plain fetch here: a 401 must NEVER sign the user out and wipe the very drafts it was about to send. */
export type OfflineSnapshot = { enabled: boolean; online: boolean; syncing: boolean; drafts: DraftView[]; chip: DraftChipState; lastSynced: number };

const SYNC_EVERY_MS = 30_000;
let backend: DraftBackend | null = null;
let service: DraftService | null = null;
let serviceUser: string | null = null;
let enabledFor: string | null = null;
let timer: number | null = null;
let running = false;
const listeners = new Set<() => void>();
let snap: OfflineSnapshot = { enabled: false, online: typeof navigator === "undefined" ? true : navigator.onLine, syncing: false, drafts: [], chip: { kind: "hidden" }, lastSynced: 0 };

const be = (): DraftBackend => (backend ??= defaultBackend());
function set(patch: Partial<OfflineSnapshot>) {
  const next = { ...snap, ...patch };
  next.chip = next.enabled ? chipState(next) : { kind: "hidden" };
  snap = next;
  for (const l of listeners) l();
}
const svc = (userId: string): DraftService => {
  if (!service || serviceUser !== userId) { service = new DraftService(be(), globalThis.crypto.subtle, userId); serviceUser = userId; }
  return service;
};

export async function refreshDrafts(): Promise<void> {
  if (!enabledFor) return;
  try { set({ drafts: await svc(enabledFor).list() }); } catch { /* storage unavailable: the queue simply is empty */ }
}

async function postSync(d: DraftView): Promise<SyncResponse> {
  const token = useAuthStore.getState().accessToken;
  if (!token) throw new SyncTransportError("auth", "not signed in");
  let res: Response;
  try {
    res = await fetch(apiUrl("/api/v1/patients/offline-drafts/sync"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": d.payload.idempotencyKey },
      body: JSON.stringify({ clientDraftId: d.id, patient: d.payload.patient, ...(d.payload.registerAsNew ? { registerAsNew: true } : {}) }),
    });
  } catch {
    throw new SyncTransportError("network", "network");
  }
  if (res.status === 401) throw new SyncTransportError("auth", "unauthorised");
  const body = (await res.json().catch(() => null)) as (SyncResponse & { code?: string; message?: string }) | null;
  if (res.status === 403) {
    // the flag was turned off, or the role lost the right to register: keep the draft, nothing is sent
    throw new SyncTransportError("auth", body?.code ?? "forbidden", body?.code);
  }
  if (res.status >= 500 || res.status === 429 || res.status === 408) throw new SyncTransportError("server", `server ${res.status}`);
  if (!res.ok || !body) throw new SyncTransportError("rejected", body?.message ?? `rejected ${res.status}`, body?.code);
  return body;
}

export async function syncNow(): Promise<void> {
  if (!enabledFor || running || !snap.online) return;
  running = true;
  set({ syncing: true });
  try {
    const s = await syncDrafts(svc(enabledFor), postSync, () => enabledFor === null);
    if (s.synced > 0) set({ lastSynced: snap.lastSynced + s.synced });
  } finally {
    running = false;
    set({ syncing: false });
    await refreshDrafts();
  }
}

/** Saves a provisional registration and returns its temporary client id. */
export async function saveOfflineDraft(userId: string, patient: Record<string, unknown>, label: string, idempotencyKey: string): Promise<string> {
  const id = await svc(userId).create({ patient, idempotencyKey, label }, newDraftId());
  await refreshDrafts();
  return id;
}

export async function discardDraft(id: string): Promise<void> {
  if (!enabledFor) return;
  await svc(enabledFor).remove(id);
  await refreshDrafts();
}
export async function registerDraftAsNew(id: string): Promise<void> {
  if (!enabledFor) return;
  await markRegisterAsNew(svc(enabledFor), id);
  await refreshDrafts();
  void syncNow();
}

/** Set synchronously at sign-out; survives a reload or a closed tab, so an interrupted wipe is finished at the next app start. */
export const OFFLINE_PURGE_PENDING_KEY = "kiorly-offline-purge-pending";

/** App start: finish a sign-out wipe that a reload or a closed tab interrupted. Never wipes without the marker (a 401 must not lose unsynced drafts). */
export async function resumePendingOfflinePurge(): Promise<boolean> {
  let pending = false;
  try { pending = localStorage.getItem(OFFLINE_PURGE_PENDING_KEY) === "1"; } catch { /* storage unavailable */ }
  if (!pending) return false;
  await purgeOfflineDraftsOnSignOut();
  return true;
}

/** Sign-out: every draft and every key on this device goes. */
export async function purgeOfflineDraftsOnSignOut(): Promise<void> {
  enabledFor = null; // stops a sync in flight before its next draft
  for (let i = 0; i < 50 && running; i += 1) await new Promise((r) => setTimeout(r, 100)); // let it finish so it cannot write a record back after the wipe
  service = null; serviceUser = null;
  try { await be().clearAll(); } catch { /* nothing to clear */ }
  try { localStorage.removeItem(OFFLINE_PURGE_PENDING_KEY); } catch { /* storage unavailable */ }
  set({ enabled: false, drafts: [], chip: { kind: "hidden" } });
}

const onOnline = () => { set({ online: true }); void syncNow(); };
const onOffline = () => set({ online: false });

function attach(userId: string, enabled: boolean) {
  if (!enabled) { enabledFor = null; set({ enabled: false, drafts: [] }); return; }
  enabledFor = userId;
  set({ enabled: true, online: navigator.onLine });
  void refreshDrafts().then(() => syncNow());
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  timer = window.setInterval(() => { void refreshDrafts().then(() => syncNow()); }, SYNC_EVERY_MS);
}
function detach() {
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

export function useOfflineDrafts(enabled: boolean): OfflineSnapshot & { save: typeof saveOfflineDraft } {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const s = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => snap, () => snap);
  useEffect(() => {
    if (!userId) return;
    attach(userId, enabled);
    return detach;
  }, [userId, enabled]);
  return { ...s, save: saveOfflineDraft };
}

/** A fetch that failed without an answer (offline, DNS, reset), as opposed to an HTTP error response. */
export function isNetworkFailure(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return e instanceof TypeError;
}
