import { expect, type APIRequestContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export const axeClean = async (page: Page, scope?: string) => {
  // audit settled UI: a dialog still fading in blends its colours with the overlay and fails colour contrast spuriously
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"), undefined, { timeout: 5_000 }).catch(() => undefined);
  const b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]);
  const r = await (scope ? b.include(scope) : b).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
};

/** Staff API token through the web origin's proxy (same path the browser uses). */
export async function apiToken(request: APIRequestContext, email: string, password = "demo"): Promise<string> {
  const r = await request.post("/api/v1/auth/login", { data: { email, password } });
  expect(r.ok(), `login ${r.status()}`).toBeTruthy();
  const body = (await r.json()) as { accessToken: string };
  return body.accessToken;
}

export const authed = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
export const uniq = () => Math.random().toString(36).slice(2, 8);
export const egPhone = () => `+2010${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
