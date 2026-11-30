/**
 * Camera QR reading with the browser's BarcodeDetector API (no QR-reading dependency exists in this workspace: `qrcode` only draws codes).
 * Where BarcodeDetector is missing (Firefox, some desktops) `qrScanSupported()` is false and the caller shows the paste-the-text fallback.
 */
type DetectorLike = { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue?: string }>> };
type DetectorCtor = new (opts: { formats: string[] }) => DetectorLike;

export function qrScanSupported(): boolean {
  const g = globalThis as { BarcodeDetector?: unknown; navigator?: Navigator };
  return typeof g.BarcodeDetector === "function" && Boolean(g.navigator?.mediaDevices?.getUserMedia);
}

export type QrScanSession = { stop: () => void };

/** Opens the rear camera into `video` and calls `onText` once per distinct readable QR text until stopped. Rejects when the camera is not allowed. */
export async function startQrScan(video: HTMLVideoElement, onText: (text: string) => void): Promise<QrScanSession> {
  const Ctor = (globalThis as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
  const detector = new Ctor({ formats: ["qr_code"] });
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  video.srcObject = stream;
  video.setAttribute("playsinline", "true");
  await video.play().catch(() => undefined);
  let stopped = false;
  let last = "";
  const tick = async () => {
    if (stopped) return;
    try {
      if (video.readyState >= 2) {
        const found = await detector.detect(video);
        const text = found[0]?.rawValue;
        if (text && text !== last) { last = text; onText(text); }
      }
    } catch { /* a frame that cannot be read is skipped */ }
    if (!stopped) window.setTimeout(() => void tick(), 250);
  };
  void tick();
  return {
    stop: () => {
      stopped = true;
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
}
