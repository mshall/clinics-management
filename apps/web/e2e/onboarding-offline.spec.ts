import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { pinLocaleAndTheme } from "./crash-sweep-helpers";
import { login } from "./helpers";
import { provisionOrg, type Fixtures } from "./support/db-fixtures";
import { axeClean, egPhone, uniq } from "./support/onboarding-helpers";

/**
 * Offline registration drafts on a PRIVATE stack: saved encrypted while offline (nothing readable in IndexedDB), synced once on reconnect, a possible duplicate goes to
 * "needs review" and is NEVER merged, discarding works, and signing out wipes the queue and the key.
 */
let fx: Fixtures;
test.beforeAll(async () => { fx = await provisionOrg({}); });
test.afterAll(async () => { await fx?.cleanup(); });

async function startOnPatients(page: Page, lang: "en" | "ar" = "en") {
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("C:", m.text().slice(0, 400)); });
  page.on("pageerror", (e) => console.log("E:", e.message));
  await pinLocaleAndTheme(page, lang, "light");
  await login(page, fx.org.admin);
  await page.goto("/patients");
  await expect(page.getByTestId("passport-scan-open")).toBeVisible({ timeout: 30_000 });
}

/** The wizard, driven the way staff do (labels are not bound to inputs, so test ids). */
async function registerViaWizard(page: Page, p: { first: string; last: string; firstAr: string; lastAr: string; phone: string }) {
  await page.getByRole("button", { name: /register patient/i }).first().click();
  await page.getByTestId("register-firstNameEn").fill(p.first);
  await page.getByTestId("register-lastNameEn").fill(p.last);
  await page.getByTestId("register-firstNameAr").fill(p.firstAr);
  await page.getByTestId("register-lastNameAr").fill(p.lastAr);
  await page.getByRole("button", { name: /^continue$/i }).click();
  await page.locator('[role="dialog"] input[autocomplete="tel"]').fill(p.phone);
  await page.getByRole("button", { name: /^continue$/i }).click();
  await page.getByTestId("acquisition-channel").selectOption("WEBSITE_GOOGLE");
  await page.getByRole("button", { name: /^create patient$/i }).click();
}

const draftsRaw = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((res, rej) => { const o = indexedDB.open("kiorly-offline-drafts"); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
  const read = (store: string) => new Promise<unknown[]>((res) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); });
  const drafts = (await read("drafts")) as Array<{ blob: { data: ArrayBuffer }; expiresAt: number; createdAt: number; state: string }>;
  const keys = await new Promise<number>((res) => { const r = db.transaction("keys").objectStore("keys").count(); r.onsuccess = () => res(r.result); });
  db.close();
  return { count: drafts.length, keys, expiresInMs: drafts[0] ? drafts[0].expiresAt - drafts[0].createdAt : 0, text: JSON.stringify(drafts.map((d) => ({ ...d, blob: { len: d.blob.data.byteLength } }))) + drafts.map((d) => String.fromCharCode(...new Uint8Array(d.blob.data).slice(0, 4000))).join("") };
});
const count = (first: string) => fx.prisma.patient.count({ where: { tenantId: fx.org.tenantId, firstNameEn: first } });

test("offline: the registration is saved encrypted on the device, the chip says so, and it syncs exactly once on reconnect", async ({ page, context }) => {
  await startOnPatients(page);
  const first = `Offy${uniq()}`;
  const phone = egPhone();
  await (context as BrowserContext).setOffline(true);
  await expect(page.getByTestId("offline-chip")).toHaveAttribute("data-state", "offline");
  await registerViaWizard(page, { first, last: "Tester", firstAr: "اوفلاين", lastAr: "اختبار", phone });
  await expect(page.getByText(/saved on this device/i)).toBeVisible();
  await expect(page.getByTestId("offline-chip")).toContainText(/Offline, 1 pending/);
  expect(await count(first)).toBe(0);
  // what is stored on the device: AES-GCM ciphertext and a key that cannot be exported; no name, phone or id in the clear
  const raw = await draftsRaw(page);
  expect(raw.count).toBe(1);
  expect(raw.keys).toBe(1);
  expect(raw.expiresInMs).toBe(24 * 3_600_000);
  for (const secret of [first, "Tester", phone, "اوفلاين"]) expect(raw.text).not.toContain(secret);
  // reconnect: the queue syncs by itself
  await context.setOffline(false);
  await expect.poll(() => count(first), { timeout: 30_000 }).toBe(1);
  await expect(page.getByTestId("offline-chip")).toHaveCount(0, { timeout: 15_000 });
  expect((await draftsRaw(page)).count).toBe(0);
  const row = await fx.prisma.patient.findFirstOrThrow({ where: { tenantId: fx.org.tenantId, firstNameEn: first } });
  expect(row.mrn).toMatch(/^MRN-\d+$/);
  // a second sync attempt of the same draft (same key) cannot create another chart: the server replays
  await page.reload();
  expect(await count(first)).toBe(1);
});

test("a possible duplicate found on sync goes to 'needs review': nothing is merged or created, and discarding removes it", async ({ page, context }) => {
  const phone = egPhone();
  const existing = await fx.prisma.patient.create({ data: { tenantId: fx.org.tenantId, mrn: `OD-${uniq()}`, firstNameEn: "Samira", lastNameEn: "Fouad", firstNameAr: "سميرة", lastNameAr: "فؤاد", gender: "F", phone, homeBranchId: fx.org.clinicId } });
  await startOnPatients(page);
  await context.setOffline(true);
  await registerViaWizard(page, { first: "Samira", last: "Fouad", firstAr: "سميرة", lastAr: "فؤاد", phone });
  await expect(page.getByText(/saved on this device/i)).toBeVisible();
  const before = await fx.prisma.patient.count({ where: { tenantId: fx.org.tenantId } });
  await context.setOffline(false);
  await expect(page.getByTestId("offline-chip")).toHaveAttribute("data-state", "conflict", { timeout: 30_000 });
  await page.getByTestId("offline-chip").click();
  const row = page.getByTestId("offline-draft-row");
  await expect(row).toHaveAttribute("data-state", "needs_review");
  await expect(row).toContainText(/similar patient already exists/i);
  await expect(row).toContainText(existing.mrn);
  await axeClean(page, '[data-testid="offline-drafts-dialog"]');
  expect(await fx.prisma.patient.count({ where: { tenantId: fx.org.tenantId } })).toBe(before); // never auto-created, never merged
  expect(await fx.prisma.patient.count({ where: { tenantId: fx.org.tenantId, phone } })).toBe(1);
  // "register as new anyway" is a person's decision, and the phone check of the normal path still stops a shared phone
  await page.getByTestId("offline-register-new").click();
  await expect(page.getByTestId("offline-draft-row")).toHaveAttribute("data-state", "needs_review", { timeout: 30_000 });
  await expect(page.getByTestId("offline-draft-row")).toContainText(/phone belongs to another patient/i);
  expect(await fx.prisma.patient.count({ where: { tenantId: fx.org.tenantId, phone } })).toBe(1);
  await page.getByTestId("offline-discard").click();
  await expect(page.getByTestId("offline-draft-row")).toHaveCount(0);
  expect((await draftsRaw(page)).count).toBe(0);
});

test("signing out wipes the offline queue and its key from the device", async ({ page, context }) => {
  await startOnPatients(page);
  await context.setOffline(true);
  await registerViaWizard(page, { first: `Gone${uniq()}`, last: "Soon", firstAr: "ذهب", lastAr: "قريبا", phone: egPhone() });
  await expect(page.getByText(/saved on this device/i)).toBeVisible();
  expect((await draftsRaw(page)).count).toBe(1);
  await context.setOffline(false);
  await page.getByRole("button", { name: /sign out/i }).first().click();
  await expect(page).toHaveURL(/login/);
  await expect.poll(async () => { await page.goto("/login"); const r = await draftsRaw(page); return r.count + r.keys; }, { timeout: 15_000 }).toBe(0);
});

for (const lang of ["en", "ar"] as const) {
  test(`axe (WCAG 2 A/AA): the sync chip on the patients page (${lang})`, async ({ page, context }) => {
    await startOnPatients(page, lang);
    await context.setOffline(true);
    await expect(page.getByTestId("offline-chip")).toBeVisible();
    await axeClean(page, '[data-testid="offline-chip"]');
    await context.setOffline(false);
  });
}
