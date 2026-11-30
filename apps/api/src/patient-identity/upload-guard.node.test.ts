import assert from "node:assert/strict";
import * as net from "node:net";
import { describe, it } from "node:test";
import { ClamdPayloadScanner, NoopPayloadScanner, guardUpload, payloadScannerFromEnv, sniffType, uploadLimitsFromEnv } from "./upload-guard";
import { HttpDocumentTextProvider } from "./http-document-text.provider";
import { MockDocumentTextProvider, UnconfiguredRealDocumentTextProvider, documentTextProviderFromEnv } from "./document-text.provider";

// SYNTHETIC bytes only: headers followed by filler. No real image or audio.
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(8)]);
const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(8)]);
const ogg = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(16)]);
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16)]);
const mp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(16)]);
const m4a = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), Buffer.alloc(16)]);
const L = { imageMaxBytes: 1000, audioMaxBytes: 2000 };
const codeOf = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { getResponse(): { code: string }; getStatus(): number }).getResponse().code + ":" + (e as { getStatus(): number }).getStatus(); } return "none"; };

describe("upload guard", () => {
  it("sniffs the allow-listed types", () => {
    assert.deepEqual([png, jpg, webp, wav, ogg, webm, mp3, m4a].map(sniffType), ["png", "jpeg", "webp", "wav", "ogg", "webm", "mp3", "m4a"]);
    assert.equal(sniffType(Buffer.from("GIF89a")), null);
    assert.equal(sniffType(Buffer.from("%PDF-1.7")), null);
    assert.equal(sniffType(Buffer.from("<svg>")), null);
  });
  it("accepts good images and audio, ignoring filename", () => {
    assert.equal(guardUpload("image", { buffer: png, mimetype: "image/png" }, L).type, "png");
    assert.equal(guardUpload("image", { buffer: jpg, mimetype: "application/octet-stream" }, L).type, "jpeg");
    assert.equal(guardUpload("audio", { buffer: wav, mimetype: "audio/wav" }, L).type, "wav");
    assert.equal(guardUpload("audio", { buffer: m4a, mimetype: "audio/mp4; codecs=x" }, L).type, "m4a");
  });
  it("rejects by sniffed type, not by claim", () => {
    assert.equal(codeOf(() => guardUpload("image", { buffer: Buffer.from("%PDF-1.7 xxxx"), mimetype: "image/png" }, L)), "UPLOAD_TYPE_NOT_ALLOWED:415");
    assert.equal(codeOf(() => guardUpload("image", { buffer: wav, mimetype: "image/png" }, L)), "UPLOAD_TYPE_NOT_ALLOWED:415");
    assert.equal(codeOf(() => guardUpload("audio", { buffer: png, mimetype: "audio/wav" }, L)), "UPLOAD_TYPE_NOT_ALLOWED:415");
  });
  it("rejects a mismatching declared mimetype, empty, missing and oversized", () => {
    assert.equal(codeOf(() => guardUpload("image", { buffer: png, mimetype: "image/jpeg" }, L)), "UPLOAD_TYPE_MISMATCH:415");
    assert.equal(codeOf(() => guardUpload("image", { buffer: Buffer.alloc(0), mimetype: "image/png" }, L)), "UPLOAD_EMPTY:400");
    assert.equal(codeOf(() => guardUpload("image", undefined, L)), "UPLOAD_REQUIRED:400");
    assert.equal(codeOf(() => guardUpload("image", { buffer: Buffer.concat([png, Buffer.alloc(1000)]), mimetype: "image/png" }, L)), "UPLOAD_TOO_LARGE:413");
    assert.equal(codeOf(() => guardUpload("audio", { buffer: Buffer.concat([wav, Buffer.alloc(2000)]), mimetype: "audio/wav" }, L)), "UPLOAD_TOO_LARGE:413");
  });
  it("limits default and are env-overridable", () => {
    assert.deepEqual(uploadLimitsFromEnv({} as NodeJS.ProcessEnv), { imageMaxBytes: 8 * 1048576, audioMaxBytes: 12 * 1048576 });
    assert.deepEqual(uploadLimitsFromEnv({ PATIENT_UPLOAD_IMAGE_MAX_BYTES: "100", PATIENT_UPLOAD_AUDIO_MAX_BYTES: "bad" } as NodeJS.ProcessEnv), { imageMaxBytes: 100, audioMaxBytes: 12 * 1048576 });
  });
});

function fakeClamd(reply: string | null, seen: { bytes: number; cmd: string } = { bytes: 0, cmd: "" }): Promise<{ port: number; close(): void; seen: typeof seen }> {
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        const nul = buf.indexOf(0);
        if (nul < 0) return;
        seen.cmd = buf.subarray(0, nul).toString();
        let off = nul + 1, total = 0;
        for (;;) {
          if (buf.length < off + 4) return;
          const n = buf.readUInt32BE(off);
          if (n === 0) break;
          if (buf.length < off + 4 + n) return;
          total += n; off += 4 + n;
        }
        seen.bytes = total;
        if (reply === null) sock.destroy(); else sock.end(reply + "\0");
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ port: (srv.address() as net.AddressInfo).port, close: () => srv.close(), seen }));
  });
}

describe("clamd INSTREAM client (fake server)", () => {
  it("passes a clean reply and streams every byte", async () => {
    const f = await fakeClamd("stream: OK");
    try {
      await new ClamdPayloadScanner({ host: "127.0.0.1", port: f.port, chunkBytes: 10 }).scan(Buffer.alloc(95, 3));
      assert.equal(f.seen.cmd, "zINSTREAM");
      assert.equal(f.seen.bytes, 95);
    } finally { f.close(); }
  });
  it("FOUND rejects with 422", async () => {
    const f = await fakeClamd("stream: Eicar-Test-Signature FOUND");
    try {
      await assert.rejects(new ClamdPayloadScanner({ host: "127.0.0.1", port: f.port }).scan(Buffer.alloc(10)), (e: { getStatus(): number; getResponse(): { code: string } }) => e.getStatus() === 422 && e.getResponse().code === "UPLOAD_REJECTED");
    } finally { f.close(); }
  });
  it("fails closed (503) when unreachable, on a dropped connection, or an ERROR reply", async () => {
    const unavailable = (e: { getStatus(): number; getResponse(): { code: string } }) => e.getStatus() === 503 && e.getResponse().code === "UPLOAD_SCAN_UNAVAILABLE";
    const dead = await fakeClamd("x"); const port = dead.port; dead.close();
    await new Promise((r) => setTimeout(r, 20));
    await assert.rejects(new ClamdPayloadScanner({ host: "127.0.0.1", port, timeoutMs: 500 }).scan(Buffer.alloc(10)), unavailable);
    const drop = await fakeClamd(null);
    try { await assert.rejects(new ClamdPayloadScanner({ host: "127.0.0.1", port: drop.port }).scan(Buffer.alloc(10)), unavailable); } finally { drop.close(); }
    const err = await fakeClamd("INSTREAM size limit exceeded. ERROR");
    try { await assert.rejects(new ClamdPayloadScanner({ host: "127.0.0.1", port: err.port }).scan(Buffer.alloc(10)), unavailable); } finally { err.close(); }
  });
  it("scanner factory: none by default, clamd by env", () => {
    assert.ok(payloadScannerFromEnv({} as NodeJS.ProcessEnv) instanceof NoopPayloadScanner);
    assert.ok(payloadScannerFromEnv({ PATIENT_UPLOAD_SCAN: "clamd", PATIENT_UPLOAD_SCAN_HOST: "h", PATIENT_UPLOAD_SCAN_PORT: "1" } as NodeJS.ProcessEnv) instanceof ClamdPayloadScanner);
  });
});

describe("document text provider factory", () => {
  const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
  it("mock by default, unconfigured real without url, http real with url", () => {
    assert.ok(documentTextProviderFromEnv(env({})) instanceof MockDocumentTextProvider);
    assert.ok(documentTextProviderFromEnv(env({ PATIENT_DOC_TEXT_URL: "http://x" })) instanceof MockDocumentTextProvider);
    assert.ok(documentTextProviderFromEnv(env({ PATIENT_DOC_TEXT_MODE: "real" })) instanceof UnconfiguredRealDocumentTextProvider);
    assert.ok(documentTextProviderFromEnv(env({ PATIENT_DOC_TEXT_MODE: "REAL", PATIENT_DOC_TEXT_URL: "http://x", PATIENT_DOC_TEXT_KEY: "k" })) instanceof HttpDocumentTextProvider);
  });
});

describe("HttpDocumentTextProvider (injected fetch)", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const data = Buffer.alloc(16, 5);
  it("ok: sends key header, clamps confidence", async () => {
    let seen: { url: string; key: string | null } = { url: "", key: null };
    const p = new HttpDocumentTextProvider({ baseUrl: "http://s/", apiKey: "k1", fetchImpl: (async (u: string, init: RequestInit) => { seen = { url: u, key: new Headers(init.headers).get("x-sidecar-key") }; return json({ lines: [{ text: "a", confidence: 1.5 }, { text: 3 }] }); }) as never });
    const r = await p.recognizeIdCard({ side: "back", data });
    assert.equal(r.status, "ok");
    assert.deepEqual(r.lines, [{ text: "a", confidence: 1 }]);
    assert.equal(seen.url, "http://s/v1/ocr/id?side=back");
    assert.equal(seen.key, "k1");
  });
  it("retake from the quality gate", async () => {
    const p = new HttpDocumentTextProvider({ baseUrl: "http://s", fetchImpl: (async () => json({ lines: [], quality: { ok: false, retake: true, reasons: ["blur"] } })) as never });
    const r = await p.recognizeInsuranceCard({ data });
    assert.equal(r.status, "retake");
    assert.deepEqual(r.quality?.reasons, ["blur"]);
  });
  it("stt ok, and no payload is unavailable", async () => {
    const p = new HttpDocumentTextProvider({ baseUrl: "http://s", fetchImpl: (async () => json({ transcript: "hello" })) as never });
    assert.equal((await p.transcribeAudio({ bytes: 16, seconds: 0, locale: "en", data })).transcript, "hello");
    assert.equal((await p.transcribeAudio({ bytes: 0, seconds: 0 })).reason, "NO_PAYLOAD");
  });
  it("timeout and 5xx are unavailable, never thrown", async () => {
    const slow = new HttpDocumentTextProvider({ baseUrl: "http://s", ocrTimeoutMs: 20, fetchImpl: ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("a"), { name: "AbortError" }))))) as never });
    const t = await slow.recognizeIdCard({ side: "front", data });
    assert.deepEqual([t.status, t.reason, t.lines.length], ["unavailable", "TIMEOUT", 0]);
    const bad = new HttpDocumentTextProvider({ baseUrl: "http://s", fetchImpl: (async () => json({}, 503)) as never });
    assert.equal((await bad.recognizeIdCard({ side: "front", data })).reason, "HTTP_503");
  });
  it("circuit opens after repeated failures and short-circuits, then closes after cooldown", async () => {
    let calls = 0, now = 1000;
    const p = new HttpDocumentTextProvider({ baseUrl: "http://s", failureThreshold: 2, cooldownMs: 500, now: () => now, fetchImpl: (async () => { calls++; return json({}, 500); }) as never });
    await p.recognizeIdCard({ side: "front", data }); await p.recognizeIdCard({ side: "front", data });
    assert.equal(p.circuitOpen, true);
    assert.equal((await p.recognizeIdCard({ side: "front", data })).reason, "CIRCUIT_OPEN");
    assert.equal(calls, 2);
    now += 600;
    assert.equal(p.circuitOpen, false);
  });
});
