import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import { decryptJson, encryptJson, newDraftKey } from "./draft-crypto";
import { MemoryDraftBackend } from "./draft-backend";
import { DRAFT_TTL_MS, DraftService, type DraftPayload } from "./draft-service";
import { chipState, markRegisterAsNew, syncDrafts, SyncTransportError, type SyncResponse } from "./draft-sync";

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const payload = (n: string): DraftPayload => ({ patient: { firstNameEn: n, phone: "01012345678" }, idempotencyKey: `key-${n}`, label: `${n} Patient` });
const setup = (userId = "u1", clock = { t: 1_000_000 }) => {
  const backend = new MemoryDraftBackend();
  return { backend, clock, svc: new DraftService(backend, subtle, userId, () => clock.t) };
};

describe("draft crypto (AES-GCM, non-extractable key)", () => {
  it("round-trips, uses a fresh nonce per encryption, and the key cannot be exported", async () => {
    const key = await newDraftKey(subtle);
    assert.equal(key.extractable, false);
    await assert.rejects(() => subtle.exportKey("raw", key));
    const a = await encryptJson(subtle, key, { phone: "01012345678" });
    const b = await encryptJson(subtle, key, { phone: "01012345678" });
    assert.notDeepEqual([...a.iv], [...b.iv]);
    assert.notDeepEqual(new Uint8Array(a.data), new Uint8Array(b.data));
    assert.deepEqual(await decryptJson(subtle, key, a), { phone: "01012345678" });
  });
  it("a different key or altered bytes decrypt to null (never garbage)", async () => {
    const k1 = await newDraftKey(subtle), k2 = await newDraftKey(subtle);
    const blob = await encryptJson(subtle, k1, { a: 1 });
    assert.equal(await decryptJson(subtle, k2, blob), null);
    const bytes = new Uint8Array(blob.data.slice(0)); bytes[0] = bytes[0]! ^ 1;
    assert.equal(await decryptJson(subtle, k1, { iv: blob.iv, data: bytes.buffer }), null);
  });
  it("the stored record holds no personal text in the clear", async () => {
    const { backend, svc } = setup();
    await svc.create({ ...payload("Mona"), patient: { firstNameEn: "Mona", phone: "01012345678", nationalId: "29001011234567" } });
    const rec = (await backend.list("u1"))[0]!;
    const clear = JSON.stringify({ ...rec, blob: undefined }) + Buffer.from(rec.blob.data).toString("latin1");
    for (const bad of ["Mona", "01012345678", "29001011234567", "key-Mona"]) assert.ok(!clear.includes(bad), bad);
  });
});

describe("draft service", () => {
  it("drafts expire after 24 hours and are removed when listed", async () => {
    const { svc, clock, backend } = setup();
    await svc.create(payload("A"));
    assert.equal((await svc.list()).length, 1);
    clock.t += DRAFT_TTL_MS - 1;
    assert.equal((await svc.list()).length, 1);
    clock.t += 2;
    assert.equal((await svc.list()).length, 0);
    assert.equal((await backend.list("u1")).length, 0);
  });
  it("a draft is only ever visible to its own user; signing out removes drafts AND keys", async () => {
    const backend = new MemoryDraftBackend();
    const a = new DraftService(backend, subtle, "u1"), b = new DraftService(backend, subtle, "u2");
    await a.create(payload("A"));
    assert.equal((await b.list()).length, 0);
    await backend.clearAll();
    assert.equal((await a.list()).length, 0);
    assert.equal(await backend.getKey("u1"), undefined);
  });
  it("a draft without its key (key lost) is unreadable and is dropped, not shown", async () => {
    const { svc, backend } = setup();
    await svc.create(payload("A"));
    (backend as unknown as { keys: Map<string, unknown> }).keys.clear();
    assert.equal((await svc.list()).length, 0);
  });
  it("temporary client ids are unique", async () => {
    const { svc } = setup();
    const ids = new Set([await svc.create(payload("A")), await svc.create(payload("B")), await svc.create(payload("C"))]);
    assert.equal(ids.size, 3);
    for (const id of ids) assert.match(id, /^draft_[A-Za-z0-9]{8,70}$/);
  });
});

describe("sync", () => {
  it("syncs oldest first with the SAME idempotency key on every try, and deletes what the server created", async () => {
    const { svc, clock } = setup();
    await svc.create(payload("A")); clock.t += 10; await svc.create(payload("B"));
    const seen: string[] = [];
    const s = await syncDrafts(svc, async (d) => { seen.push(d.payload.idempotencyKey); return { status: "CREATED", patientId: "p", mrn: "MRN-1" }; });
    assert.deepEqual(seen, ["key-A", "key-B"]);
    assert.equal(s.synced, 2);
    assert.equal((await svc.list()).length, 0);
  });
  it("a network failure keeps the draft pending, stops the run, and a retry uses the same key", async () => {
    const { svc, clock } = setup();
    await svc.create(payload("A")); clock.t += 10; await svc.create(payload("B"));
    let calls = 0;
    const s1 = await syncDrafts(svc, async () => { calls += 1; throw new SyncTransportError("network", "offline"); });
    assert.equal(calls, 1);
    assert.equal(s1.stoppedOffline, true);
    const left = await svc.list();
    assert.deepEqual(left.map((d) => d.state), ["pending", "pending"]);
    assert.equal(left[0]!.attempts, 1);
    const keys: string[] = [];
    await syncDrafts(svc, async (d) => { keys.push(d.payload.idempotencyKey); return { status: "REPLAYED", patientId: "p", mrn: "MRN-1" }; });
    assert.deepEqual(keys, ["key-A", "key-B"]);
  });
  it("a possible match or conflict moves the draft to needs review, keeps the candidates, and is NEVER merged or retried by itself", async () => {
    const { svc } = setup();
    await svc.create(payload("A"));
    const r: SyncResponse = { status: "NEEDS_REVIEW", reason: "POSSIBLE_MATCH", candidates: [{ patientId: "p9", mrn: "MRN-9", fullNameEn: "Mona Hassan", fullNameAr: null, birthYear: 1990, outcome: "POSSIBLE_MATCH", score: 0.9, nationalIdMasked: null, phoneMasked: "**1234" }] };
    let calls = 0;
    await syncDrafts(svc, async () => { calls += 1; return r; });
    const [d] = await svc.list();
    assert.equal(d!.state, "needs_review");
    assert.equal(d!.reason, "POSSIBLE_MATCH");
    assert.equal(d!.payload.review?.candidates[0]?.patientId, "p9");
    assert.equal(d!.payload.registerAsNew, false);
    await syncDrafts(svc, async () => { calls += 1; return r; });
    assert.equal(calls, 1, "a needs-review draft is not sent again until a person decides");
  });
  it("'register as new' is an explicit decision: it re-queues the draft with that flag, nothing else changes", async () => {
    const { svc } = setup();
    const id = await svc.create(payload("A"));
    await syncDrafts(svc, async () => ({ status: "NEEDS_REVIEW", reason: "PHONE_IN_USE", candidates: [] }));
    await markRegisterAsNew(svc, id);
    const [d] = await svc.list();
    assert.equal(d!.state, "pending");
    assert.equal(d!.payload.registerAsNew, true);
    assert.equal(d!.payload.idempotencyKey, "key-A");
    assert.equal(d!.payload.review, undefined);
  });
  it("a refusal (validation) is 'failed' with a code; auth failures keep the draft and stop; server errors keep it pending", async () => {
    const { svc, clock } = setup();
    await svc.create(payload("A")); clock.t += 1; await svc.create(payload("B"));
    const s = await syncDrafts(svc, async (d) => { if (d.payload.idempotencyKey === "key-A") throw new SyncTransportError("rejected", "bad phone", "VALIDATION"); throw new SyncTransportError("server", "500"); });
    assert.equal(s.failed, 1);
    const l = await svc.list();
    assert.deepEqual(l.map((d) => d.state), ["failed", "pending"]);
    assert.equal(l[0]!.reason, "VALIDATION");
    const auth = await syncDrafts(svc, async () => { throw new SyncTransportError("auth", "401"); });
    assert.equal(auth.synced, 0);
    assert.equal((await svc.list()).find((d) => d.payload.idempotencyKey === "key-B")!.state, "pending");
  });
  it("cancelling stops before the next draft", async () => {
    const { svc, clock } = setup();
    await svc.create(payload("A")); clock.t += 1; await svc.create(payload("B"));
    let n = 0;
    await syncDrafts(svc, async () => ({ status: "CREATED", patientId: "p", mrn: "m" }), () => n++ >= 1);
    assert.equal((await svc.list()).length, 1);
  });
});

describe("chip", () => {
  const d = (...states: Array<"pending" | "syncing" | "needs_review" | "failed">) => states.map((state) => ({ state }));
  it("offline / pending N / syncing / conflict, conflict first", () => {
    assert.deepEqual(chipState({ online: true, syncing: false, drafts: [] }), { kind: "hidden" });
    assert.deepEqual(chipState({ online: false, syncing: false, drafts: [] }), { kind: "offline", pending: 0 });
    assert.deepEqual(chipState({ online: true, syncing: false, drafts: d("pending", "pending") }), { kind: "pending", count: 2 });
    assert.deepEqual(chipState({ online: true, syncing: true, drafts: d("pending") }), { kind: "syncing", pending: 1 });
    assert.deepEqual(chipState({ online: true, syncing: true, drafts: d("pending", "needs_review") }), { kind: "conflict", count: 1 });
    assert.deepEqual(chipState({ online: false, syncing: false, drafts: d("pending", "failed") }), { kind: "conflict", count: 1 });
    assert.deepEqual(chipState({ online: false, syncing: false, drafts: d("pending") }), { kind: "offline", pending: 1 });
  });
});
