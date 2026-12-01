/**
 * E50: process-local request statistics (count, 5xx, 4xx, latency samples) per route class, per minute, kept for one hour. It measures what THIS process saw since
 * it started; it is NOT fleet-wide availability (that needs the load balancer or a synthetic monitor). Same pattern as Kiorly Lab ADR-085.
 */
const BUCKET_MS = 60_000;
const KEEP = 60;
const MAX_ROUTES = 400;
const MAX_SAMPLES_PER_BUCKET = 500;
export interface Bucket { t: number; n: number; err5xx: number; err4xx: number; ms: number[] }

export class ApiStats {
  private readonly routes = new Map<string, Bucket[]>();
  startedAt = Date.now();

  /** `GET /patients/:id/notes`: ids (long tokens or digits) collapse so cardinality stays bounded; the `/api/v1` prefix is dropped. */
  static routeClass(method: string, path: string): string {
    const p = path.split("?")[0]!.replace(/^\/api\/v\d+/, "").split("/").map((s) => (/^[A-Za-z0-9_-]{16,}$/.test(s) || /^\d+$/.test(s) ? ":id" : s)).join("/");
    return `${method.toUpperCase()} ${p || "/"}`;
  }

  record(method: string, path: string, status: number, ms: number, now = Date.now()): void {
    const key = ApiStats.routeClass(method, path);
    let arr = this.routes.get(key);
    if (!arr) { if (this.routes.size >= MAX_ROUTES) return; arr = []; this.routes.set(key, arr); }
    const t = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    let b = arr[arr.length - 1];
    if (!b || b.t !== t) { b = { t, n: 0, err5xx: 0, err4xx: 0, ms: [] }; arr.push(b); while (arr.length > KEEP) arr.shift(); }
    b.n++;
    if (status >= 500) b.err5xx++; else if (status >= 400) b.err4xx++;
    if (b.ms.length < MAX_SAMPLES_PER_BUCKET) b.ms.push(ms);
  }

  /** Request counts for routes matching `match` in the last `windowMin` minutes. `good` = not answered with a 5xx. */
  availabilityCounts(match: (k: string) => boolean, windowMin: number, now = Date.now()): { good: number; total: number } {
    let n = 0, bad = 0;
    for (const [k, arr] of this.routes) if (match(k)) for (const b of arr) if (b.t >= now - windowMin * BUCKET_MS) { n += b.n; bad += b.err5xx; }
    return { good: n - bad, total: n };
  }

  /** Share of retained latency samples at or under `thresholdMs` (sampled: the first 500 requests of a route per minute). */
  latencyCounts(match: (k: string) => boolean, thresholdMs: number, windowMin: number, now = Date.now()): { good: number; total: number } {
    let good = 0, total = 0;
    for (const [k, arr] of this.routes) if (match(k)) for (const b of arr) if (b.t >= now - windowMin * BUCKET_MS) for (const v of b.ms) { total++; if (v <= thresholdMs) good++; }
    return { good, total };
  }

  routeCount(): number { return this.routes.size; }
  reset(): void { this.routes.clear(); this.startedAt = Date.now(); }
}
export const apiStats = new ApiStats();
