import { expect, test } from "@playwright/test";
import { pinLocaleAndTheme } from "./crash-sweep-helpers";
import { login } from "./helpers";
import { provisionOrg, type Fixtures } from "./support/db-fixtures";
import { axeClean, uniq } from "./support/onboarding-helpers";

/** Emergency registration (sex + age estimate, or nothing) and the reconciliation list on a PRIVATE stack. */
let fx: Fixtures;
test.beforeAll(async () => { fx = await provisionOrg({}); });
test.afterAll(async () => { await fx?.cleanup(); });

test("open an emergency chart with nothing but an age estimate; it is listed for reconciliation; linking merges only on the explicit click", async ({ page }) => {
  await pinLocaleAndTheme(page, "en", "light");
  await login(page, fx.org.admin);
  await page.goto("/patients");
  await page.getByTestId("emergency-open").click();
  await axeClean(page, '[data-testid="emergency-dialog"]');
  await page.getByTestId("emergency-sex").selectOption("M");
  await page.getByTestId("emergency-age").fill("40");
  await page.getByTestId("emergency-submit").click();
  await expect(page.getByTestId("emergency-done")).toContainText(/MRN-\d+/);
  const em = await fx.prisma.patient.findFirstOrThrow({ where: { tenantId: fx.org.tenantId, isEmergency: true } });
  expect(em.profileComplete).toBe(false);
  expect(em.approxAgeYears).toBe(40);
  expect(em.dob).toBeNull();
  const full = await fx.prisma.patient.create({ data: { tenantId: fx.org.tenantId, mrn: `EM-${uniq()}`, firstNameEn: "Walid", lastNameEn: "Real", firstNameAr: "وليد", lastNameAr: "حقيقي", gender: "M", phone: "+201000000555", homeBranchId: fx.org.clinicId } });
  await page.goto("/patients/emergency-reconciliation");
  await expect(page.getByTestId("emergency-row")).toHaveCount(1);
  await page.waitForTimeout(800); // let the page-enter animation finish: axe contrast checks read mid-fade colours
  await axeClean(page);
  expect((await fx.prisma.patient.findUniqueOrThrow({ where: { id: em.id } })).deletedAt).toBeNull(); // listing never merges
  await page.getByTestId("emergency-link-open").click();
  await page.getByTestId("emergency-link-search").fill("Walid");
  await page.getByTestId("emergency-link-confirm").click();
  await expect.poll(async () => (await fx.prisma.patient.findUniqueOrThrow({ where: { id: em.id } })).deletedAt !== null, { timeout: 15_000 }).toBe(true);
  expect((await fx.prisma.patient.findUniqueOrThrow({ where: { id: full.id } })).deletedAt).toBeNull();
  await expect(page.getByTestId("emergency-none")).toBeVisible();
});

test("an emergency chart never blocks the visit: it can be checked in and used while the profile is incomplete", async ({ request, page }) => {
  await pinLocaleAndTheme(page, "en", "light");
  await login(page, fx.org.admin);
  const token = await page.evaluate(() => (JSON.parse(localStorage.getItem("cms-auth") ?? "{}") as { state?: { accessToken?: string } }).state?.accessToken);
  expect(token).toBeTruthy();
  const created = await request.post("/api/v1/patients/emergency", { headers: { Authorization: `Bearer ${token}` }, data: {} });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const doctor = await fx.prisma.user.findFirstOrThrow({ where: { tenantId: fx.org.tenantId, role: "PHYSICIAN" } });
  const apt = await fx.prisma.appointment.create({ data: { tenantId: fx.org.tenantId, clinicId: fx.org.clinicId, patientId: id, clinicianId: doctor.id, startsAt: new Date(), status: "SCHEDULED" } });
  const checkIn = await request.post(`/api/v1/front-desk/appointments/${apt.id}/check-in`, { headers: { Authorization: `Bearer ${token}` }, data: {} });
  expect(checkIn.status(), await checkIn.text()).toBeLessThan(300);
});
