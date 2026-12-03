import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * Performance budget (UX pass, 3 Dec 2026) with Lighthouse's mobile profile emulated in Chromium: 4x CPU slowdown, 150 ms RTT, 1.6 Mbps down,
 * 750 Kbps up, 390x844. Against a PRODUCTION build (`vite build` + `vite preview`, PLAYWRIGHT_BASE_URL), cold cache per page.
 * Budgets come from perf/lighthouse/budget.json (FCP, LCP, script transfer, total transfer) plus CLS <= 0.1. Writes perf-budget.json
 * (PERF_OUT). The interactive (TTI) budget is approximated by load-event end under the same throttling.
 */
const BUDGET = JSON.parse(readFileSync(join(process.cwd(), "../../perf/lighthouse/budget.json"), "utf8"))[0] as {
  timings: Array<{ metric: string; budget: number }>; resourceSizes: Array<{ resourceType: string; budget: number }>;
};
const ms = (m: string) => BUDGET.timings.find((t) => t.metric === m)!.budget;
const kb = (r: string) => BUDGET.resourceSizes.find((x) => x.resourceType === r)!.budget;
const OUT = process.env.PERF_OUT ?? join(process.cwd(), "test-results", "perf-budget");
const PAGES = (process.env.PERF_PAGES ?? "/login|en,/login|ar,/signup|en,/forgot-password|ar,/kiosk|ar").split(",").map((p) => { const [path, lang] = p.split("|"); return { path: path!, lang: (lang ?? "en") as "en" | "ar" }; });

async function measure(page: Page, path: string, lang: "en" | "ar") {
  await page.addInitScript((l) => { try { localStorage.setItem("cms_locale", l); document.cookie = `cms_locale=${l}; Path=/`; } catch { /* */ } }, lang);
  await page.addInitScript(() => {
    const w = window as unknown as { __lcp: number; __cls: number; __fcp: number };
    w.__lcp = 0; w.__cls = 0; w.__fcp = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") w.__fcp = e.startTime; }).observe({ type: "paint", buffered: true });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const w = window as unknown as { __lcp: number; __cls: number; __fcp: number };
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const sum = (f: (r: PerformanceResourceTiming) => boolean) => Math.round(res.filter(f).reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0) / 1024);
    return { fcp: Math.round(w.__fcp), lcp: Math.round(w.__lcp), cls: Number(w.__cls.toFixed(3)), loadEnd: Math.round(nav.loadEventEnd), scriptKb: sum((r) => r.initiatorType === "script" || /\.m?js(\?|$)/.test(r.name)), totalKb: sum(() => true) + Math.round((nav.transferSize || 0) / 1024) };
  });
}

test("performance budget on the public entry pages (mobile, slow 4G, 4x CPU)", async ({ browser }) => {
  test.setTimeout(600_000);
  const rows: Array<Record<string, unknown>> = [];
  const failures: string[] = [];
  for (const p of PAGES) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const m = await measure(page, p.path, p.lang);
    await ctx.close();
    rows.push({ ...p, ...m });
    if (m.fcp > ms("first-contentful-paint")) failures.push(`${p.path} ${p.lang}: FCP ${m.fcp} > ${ms("first-contentful-paint")}`);
    if (m.lcp > ms("largest-contentful-paint")) failures.push(`${p.path} ${p.lang}: LCP ${m.lcp} > ${ms("largest-contentful-paint")}`);
    if (m.cls > 0.1) failures.push(`${p.path} ${p.lang}: CLS ${m.cls} > 0.1`);
    if (m.loadEnd > ms("interactive")) failures.push(`${p.path} ${p.lang}: load ${m.loadEnd} > ${ms("interactive")}`);
    if (m.scriptKb > kb("script")) failures.push(`${p.path} ${p.lang}: script ${m.scriptKb} KB > ${kb("script")}`);
    if (m.totalKb > kb("total")) failures.push(`${p.path} ${p.lang}: total ${m.totalKb} KB > ${kb("total")}`);
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "perf-budget.json"), JSON.stringify({ at: new Date().toISOString(), profile: "mobile 390x844, 150ms RTT, 1.6Mbps down, 4x CPU, cold cache", budget: BUDGET, rows, failures }, null, 2));
  console.log(JSON.stringify(rows, null, 1));
  expect(failures, failures.join("\n")).toEqual([]);
});
