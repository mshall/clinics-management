import type { EncryptedBlob } from "./draft-crypto";

export type DraftState = "pending" | "syncing" | "needs_review" | "failed";

/** What is stored in the clear: no name, phone or id, only bookkeeping. Everything personal is inside `blob`. */
export type DraftRecord = {
  id: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  state: DraftState;
  attempts: number;
  reason?: string;
  blob: EncryptedBlob;
};

export interface DraftBackend {
  list(userId: string): Promise<DraftRecord[]>;
  put(rec: DraftRecord): Promise<void>;
  delete(id: string): Promise<void>;
  getKey(userId: string): Promise<CryptoKey | undefined>;
  putKey(userId: string, key: CryptoKey): Promise<void>;
  /** Every draft and every key (sign-out). */
  clearAll(): Promise<void>;
}

export class MemoryDraftBackend implements DraftBackend {
  private drafts = new Map<string, DraftRecord>();
  private keys = new Map<string, CryptoKey>();
  async list(userId: string) { return [...this.drafts.values()].filter((d) => d.userId === userId).sort((a, b) => a.createdAt - b.createdAt); }
  async put(rec: DraftRecord) { this.drafts.set(rec.id, rec); }
  async delete(id: string) { this.drafts.delete(id); }
  async getKey(userId: string) { return this.keys.get(userId); }
  async putKey(userId: string, key: CryptoKey) { this.keys.set(userId, key); }
  async clearAll() { this.drafts.clear(); this.keys.clear(); }
}

const DB = "kiorly-offline-drafts";
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

/** IndexedDB backend. Two stores: `drafts` (encrypted records) and `keys` (non-extractable CryptoKeys). */
export class IdbDraftBackend implements DraftBackend {
  private dbp: Promise<IDBDatabase> | null = null;
  private db(): Promise<IDBDatabase> {
    this.dbp ??= new Promise((res, rej) => {
      const o = indexedDB.open(DB, 1);
      o.onupgradeneeded = () => {
        const db = o.result;
        const drafts = db.createObjectStore("drafts", { keyPath: "id" });
        drafts.createIndex("userId", "userId");
        db.createObjectStore("keys");
      };
      o.onsuccess = () => res(o.result);
      o.onerror = () => rej(o.error);
    });
    return this.dbp;
  }
  async list(userId: string) {
    const db = await this.db();
    const rows = await req(db.transaction("drafts").objectStore("drafts").index("userId").getAll(userId)) as DraftRecord[];
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  }
  async put(rec: DraftRecord) { const tx = (await this.db()).transaction("drafts", "readwrite"); tx.objectStore("drafts").put(rec); await done(tx); }
  async delete(id: string) { const tx = (await this.db()).transaction("drafts", "readwrite"); tx.objectStore("drafts").delete(id); await done(tx); }
  async getKey(userId: string) { return (await req((await this.db()).transaction("keys").objectStore("keys").get(userId))) as CryptoKey | undefined; }
  async putKey(userId: string, key: CryptoKey) { const tx = (await this.db()).transaction("keys", "readwrite"); tx.objectStore("keys").put(key, userId); await done(tx); }
  async clearAll() {
    const db = await this.db();
    const tx = db.transaction(["drafts", "keys"], "readwrite");
    tx.objectStore("drafts").clear();
    tx.objectStore("keys").clear();
    await done(tx);
  }
}

export function defaultBackend(): DraftBackend {
  try { if (typeof indexedDB !== "undefined") return new IdbDraftBackend(); } catch { /* fall through */ }
  return new MemoryDraftBackend();
}
