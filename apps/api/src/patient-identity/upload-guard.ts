import { HttpException } from "@nestjs/common";
import * as net from "node:net";

/**
 * Payload guard for the photo / voice upload endpoints. Pure functions, no I/O except the optional clamd scanner.
 * WHAT THIS DOES: sniffs the type from MAGIC BYTES (the client mimetype and filename are never trusted), enforces size caps, rejects empty files and a declared
 * mimetype that contradicts the sniffed type. WHAT IT DOES NOT DO: with PATIENT_UPLOAD_SCAN=none (the default) nothing is scanned for malware. A magic byte
 * check proves a file STARTS like an image or audio clip, not that it is harmless. Set PATIENT_UPLOAD_SCAN=clamd to add a real antivirus scan (fail closed).
 */
export type UploadKind = "image" | "audio";
export type SniffedType = "jpeg" | "png" | "webp" | "wav" | "ogg" | "webm" | "mp3" | "m4a";

const MIME_FOR: Record<SniffedType, string[]> = {
  jpeg: ["image/jpeg", "image/jpg", "image/pjpeg"],
  png: ["image/png"],
  webp: ["image/webp"],
  wav: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  ogg: ["audio/ogg", "audio/opus", "application/ogg"],
  webm: ["audio/webm", "video/webm", "audio/x-matroska", "video/x-matroska"],
  mp3: ["audio/mpeg", "audio/mp3"],
  m4a: ["audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "video/mp4"],
};
const IMAGE_TYPES: SniffedType[] = ["jpeg", "png", "webp"];
const AUDIO_TYPES: SniffedType[] = ["wav", "ogg", "webm", "mp3", "m4a"];

export const DEFAULT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const DEFAULT_AUDIO_MAX_BYTES = 12 * 1024 * 1024;

export function uploadLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): { imageMaxBytes: number; audioMaxBytes: number } {
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : d; };
  return { imageMaxBytes: num(env.PATIENT_UPLOAD_IMAGE_MAX_BYTES, DEFAULT_IMAGE_MAX_BYTES), audioMaxBytes: num(env.PATIENT_UPLOAD_AUDIO_MAX_BYTES, DEFAULT_AUDIO_MAX_BYTES) };
}

const ascii = (b: Uint8Array, at: number, s: string): boolean => {
  if (b.length < at + s.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};

/** Type from the first bytes only. Returns null for anything not on the allow-list. */
export function sniffType(b: Uint8Array): SniffedType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG") && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (ascii(b, 0, "OggS")) return "ogg";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (ascii(b, 0, "ID3")) return "mp3";
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return "mp3";
  if (ascii(b, 4, "ftyp")) return "m4a";
  return null;
}

const reject = (status: number, code: string, message: string) => new HttpException({ code, message }, status);

export interface GuardedUpload { kind: UploadKind; type: SniffedType; bytes: number; data: Uint8Array }

export function guardUpload(
  kind: UploadKind,
  file: { buffer?: Uint8Array; size?: number; mimetype?: string } | undefined,
  limits: { imageMaxBytes: number; audioMaxBytes: number } = uploadLimitsFromEnv(),
): GuardedUpload {
  if (!file || !file.buffer) throw reject(400, "UPLOAD_REQUIRED", "A file is required in the 'file' field");
  const data = file.buffer;
  if (data.byteLength === 0) throw reject(400, "UPLOAD_EMPTY", "The file is empty");
  const max = kind === "image" ? limits.imageMaxBytes : limits.audioMaxBytes;
  if (data.byteLength > max) throw reject(413, "UPLOAD_TOO_LARGE", `The file is larger than ${Math.floor(max / (1024 * 1024))} MB`);
  const type = sniffType(data);
  const allowed = kind === "image" ? IMAGE_TYPES : AUDIO_TYPES;
  if (!type || !allowed.includes(type)) {
    throw reject(415, "UPLOAD_TYPE_NOT_ALLOWED", kind === "image" ? "Only JPEG, PNG or WEBP photos are accepted" : "Only WAV, OGG, WEBM, MP3 or M4A audio is accepted");
  }
  const declared = (file.mimetype ?? "").split(";")[0]!.trim().toLowerCase();
  if (declared && declared !== "application/octet-stream" && !MIME_FOR[type].includes(declared)) {
    throw reject(415, "UPLOAD_TYPE_MISMATCH", "The declared file type does not match the file content");
  }
  return { kind, type, bytes: data.byteLength, data };
}

// ---- malware scan seam

export interface PayloadScanner {
  readonly name: string;
  /** Resolves when clean; throws an HttpException (422 UPLOAD_REJECTED or 503 UPLOAD_SCAN_UNAVAILABLE) otherwise. */
  scan(data: Uint8Array): Promise<void>;
}

export const PAYLOAD_SCANNER = Symbol("PAYLOAD_SCANNER");

/** Default: scans nothing. Documented honestly: only type and size sniffing protect this path. */
export class NoopPayloadScanner implements PayloadScanner {
  readonly name = "none";
  async scan(): Promise<void> { /* intentionally nothing */ }
}

export interface ClamdOptions { host: string; port: number; timeoutMs?: number; chunkBytes?: number }

/** Minimal clamd INSTREAM client. FAIL CLOSED: any connection problem, timeout or unreadable reply rejects with 503; FOUND rejects with 422. */
export class ClamdPayloadScanner implements PayloadScanner {
  readonly name = "clamd";
  constructor(private readonly o: ClamdOptions) {}

  scan(data: Uint8Array): Promise<void> {
    const timeoutMs = this.o.timeoutMs ?? 10_000;
    const chunk = this.o.chunkBytes ?? 64 * 1024;
    return new Promise<void>((resolve, rejectP) => {
      let settled = false;
      const sock = net.connect({ host: this.o.host, port: this.o.port });
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        err ? rejectP(err) : resolve();
      };
      const unavailable = () => done(reject(503, "UPLOAD_SCAN_UNAVAILABLE", "The upload could not be scanned. Try again later or continue manually"));
      sock.setTimeout(timeoutMs, unavailable);
      sock.on("error", unavailable);
      let reply = "";
      sock.on("data", (d) => { reply += d.toString("utf8"); });
      sock.on("end", () => {
        const r = reply.replace(/\0/g, "").trim();
        if (/\bFOUND$/.test(r)) return done(reject(422, "UPLOAD_REJECTED", "The upload was rejected by the security scan"));
        if (/\bOK$/.test(r)) return done();
        return unavailable();
      });
      sock.on("close", () => { if (!settled) unavailable(); });
      sock.on("connect", () => {
        sock.write("zINSTREAM\0");
        for (let i = 0; i < data.byteLength; i += chunk) {
          const part = data.subarray(i, Math.min(i + chunk, data.byteLength));
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.byteLength, 0);
          sock.write(len);
          sock.write(part);
        }
        sock.write(Buffer.alloc(4)); // zero-length chunk ends the stream
      });
    });
  }
}

export function payloadScannerFromEnv(env: NodeJS.ProcessEnv = process.env): PayloadScanner {
  if (env.PATIENT_UPLOAD_SCAN?.trim().toLowerCase() !== "clamd") return new NoopPayloadScanner();
  const host = env.PATIENT_UPLOAD_SCAN_HOST?.trim() || "127.0.0.1";
  const port = Number(env.PATIENT_UPLOAD_SCAN_PORT) || 3310;
  return new ClamdPayloadScanner({ host, port });
}
