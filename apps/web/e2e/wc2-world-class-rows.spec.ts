import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { login } from "./helpers";
import { AGENCY, apiBase, apiLogin, prisma, uiLogin } from "./nurse-fixtures";

/**
 * Wave 2 world-class Nurse and Physio rows, in the browser (local demo seed, private stack only):
 *  - a general clinic (the demo copy of Dr Ahmed's practice) sees no physiotherapy nav or workspace and gets 403 from the Nurse rows; it does see group classes (FC-WC);
 *  - with the physiotherapy pack enabled, the workspace appears; the patient completes a questionnaire on the phone page and ticks today's exercise;
 *  - a Nurse agency nurse reports an incident from the incident register.
 * Test-only data is created through the real API (and a pack override / share-token row directly in the local DB), and removed afterwards.
 */
const OWNER = "dr.ahmed@drahmedshall.com";

async function ownerToken(baseURL: string, request: import("@playwright/test").APIRequestContext) {
  const res = await request.post(`${apiBase(baseURL)}/auth/login`, { data: { email: OWNER, password: "demo" } });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { accessToken: string }).accessToken;
}

// every test here uses the same demo organisation and one of them switches its physiotherapy pack: never run them at the same time
test.describe.configure({ mode: "serial" });

test.describe("wave 2 Nurse and Physio", () => {
  test("a general clinic sees no physiotherapy workspace and the Nurse rows answer 403", async ({ page, request, baseURL }) => {
    const user = await prisma.user.findFirstOrThrow({ where: { email: OWNER }, select: { tenantId: true } });
    await prisma.tenantEntitlementOverride.deleteMany({ where: { tenantId: user.tenantId!, key: "pack_physio" } });
    await login(page, OWNER);
    // FC-WC (contracts 1.62.0): group classes reach every clinic, outside the physiotherapy workspace
    await expect(page.getByTestId("nav-group-classes")).toBeVisible();
    await page.getByTestId("nav-group-classes").click();
    await expect(page.getByTestId("physio-groups")).toBeVisible();
    await expect(page.getByTestId("nav-physio")).toHaveCount(0); // checked once the menu has loaded (the group entry above proves it)
    await page.goto("/physio");
    await expect(page.getByText(/physiotherapy workspace is for organisations|مساحة العلاج الطبيعي للمنشآت/)).toBeVisible();
    const token = await ownerToken(baseURL!, request);
    const inc = await request.get(`${apiBase(baseURL!)}/nurse/incidents`, { headers: { Authorization: `Bearer ${token}` } });
    expect(inc.status()).toBe(403);
    expect(((await inc.json()) as { code: string }).code).toBe("NURSE_EDITION_REQUIRED");
    const ws = await request.get(`${apiBase(baseURL!)}/clinical/physio/wc/workspace`, { headers: { Authorization: `Bearer ${token}` } });
    expect(((await ws.json()) as { enabled: boolean }).enabled).toBe(false);
  });

  test("physiotherapy pack: workspace in the nav; the patient completes a questionnaire and ticks today's exercise", async ({ page, request, baseURL }) => {
    const user = await prisma.user.findFirstOrThrow({ where: { email: OWNER }, select: { id: true, tenantId: true } });
    const tenantId = user.tenantId!;
    await prisma.tenantEntitlementOverride.upsert({ where: { tenantId_key: { tenantId, key: "pack_physio" } }, create: { tenantId, key: "pack_physio", valueJson: true, reason: "E2E wave 2", createdBy: user.id }, update: { valueJson: true } });
    // physiotherapy actions are inside a physiotherapist's scope of practice: a temporary physiotherapist on the demo tenant (same demo password)
    const owner = await prisma.user.findFirstOrThrow({ where: { email: OWNER }, select: { passwordHash: true } });
    const ptEmail = `e2e.pt.${Date.now()}@drahmedshall.com`;
    const pt = await prisma.user.create({ data: { tenantId, email: ptEmail, passwordHash: owner.passwordHash, displayName: "E2E Physio", role: "PHYSICIAN", profession: "PHYSIOTHERAPIST" } });
    try {
      const login1 = await request.post(`${apiBase(baseURL!)}/auth/login`, { data: { email: ptEmail, password: "demo" } });
      expect(login1.ok()).toBeTruthy();
      const token = ((await login1.json()) as { accessToken: string }).accessToken;
      const h = { Authorization: `Bearer ${token}` };
      const api = apiBase(baseURL!);
      const patient = await prisma.patient.findFirstOrThrow({ where: { tenantId, deletedAt: null }, select: { id: true } });
      const ref = await (await request.post(`${api}/clinical/physio/referrals`, { headers: h, data: { patientId: patient.id, source: "ATTACHED_DOCUMENT", referringDoctorName: "E2E Ortho" } })).json();
      const plan = await (await request.post(`${api}/clinical/physio/plans`, { headers: h, data: { patientId: patient.id, referralId: ref.id, sessionCount: 4, frequencyPerWeek: 2 } })).json();
      expect(plan.id).toBeTruthy();

      await login(page, OWNER);
      await expect(page.getByTestId("nav-physio")).toBeVisible();
      await page.getByTestId("nav-physio").click();
      await expect(page.getByTestId("physio-workspace")).toBeVisible();

      const inv = await (await request.post(`${api}/clinical/physio/wc/outcomes/invites`, { headers: h, data: { patientId: patient.id, planId: plan.id, instrument: "PSFS" } })).json();
      const patientPage = await page.context().newPage();
      await patientPage.goto(inv.path);
      await patientPage.locator("#pub-activities-n0").fill("Climbing stairs");
      await patientPage.locator("#pub-activities-r0").fill("4");
      await patientPage.getByRole("button", { name: /^(Send|إرسال)$/ }).click();
      await expect(patientPage.getByRole("status")).toContainText(/Thank you|شكرًا/);
      const scores = await (await request.get(`${api}/clinical/physio/wc/patients/${patient.id}/outcomes`, { headers: h })).json();
      expect(scores.items[0].points.at(-1).completedBy).toBe("PATIENT");

      const ex = await (await request.post(`${api}/clinical/physio/wc/exercises`, { headers: h, data: { nameEn: "E2E Bridge", nameAr: "الجسر", instructionsEn: "Lift hips", instructionsAr: "ارفع الحوض", bodyRegion: "LOWER_BACK", defaultSets: 3, defaultReps: 10 } })).json();
      await request.put(`${api}/clinical/physio/wc/plans/${plan.id}/home-programme`, { headers: h, data: { items: [{ libraryItemId: ex.id }] } });
      const raw = randomBytes(18).toString("base64url");
      await prisma.physioHepLink.create({ data: { tenantId, planId: plan.id, tokenHash: createHash("sha256").update(raw).digest("hex"), expiresAt: new Date(Date.now() + 86_400_000) } });
      await patientPage.goto(`/hep/${raw}`);
      await expect(patientPage.getByText("E2E Bridge")).toBeVisible();
      await patientPage.getByRole("button", { name: /I did this today|أنجزت هذا اليوم/ }).click();
      await expect(patientPage.getByRole("button", { name: /Done today|أُنجز اليوم/ })).toBeDisabled();
      expect(await prisma.hepAdherenceLog.count({ where: { planId: plan.id } })).toBe(1);
      await prisma.exerciseLibraryItem.delete({ where: { id: ex.id } });
    } finally {
      await prisma.tenantEntitlementOverride.deleteMany({ where: { tenantId, key: "pack_physio" } });
      await prisma.user.delete({ where: { id: pt.id } }).catch(() => undefined);
    }
  });

  test("Nurse agency: a nurse reports a fall from the incident register", async ({ page, request, baseURL }) => {
    const exists = await prisma.user.findFirst({ where: { email: AGENCY.nurse1 }, select: { id: true } });
    test.skip(!exists, "nurse demo seed not loaded (npm run db:seed:nurse -w api)");
    await apiLogin(request, baseURL!, AGENCY.nurse1);
    await uiLogin(page, AGENCY.nurse1);
    await page.goto("/nurse/incidents");
    await expect(page.getByTestId("nurse-incidents")).toBeVisible();
    const text = `E2E fall near the bed ${Date.now()}`;
    await page.locator("#inc-cat").selectOption("FALL");
    await page.locator("#inc-harm").selectOption("MINOR");
    await page.locator("#inc-sum").fill(text);
    await page.getByRole("button", { name: /^(Report|إبلاغ)$/ }).click();
    await expect(page.getByText(text)).toBeVisible();
    await prisma.clinicalIncident.deleteMany({ where: { summaryEn: text } });
  });
});

test.describe("FC-WC shared rows for general clinics", () => {
  test("a clinic manager of the demo practice sees patient feedback, licence expiry and data requests, and logs a data request", async ({ page }) => {
    const ADMIN = "admin@drahmedshall.com";
    const user = await prisma.user.findFirstOrThrow({ where: { email: ADMIN }, select: { tenantId: true } });
    const patient = await prisma.patient.findFirstOrThrow({ where: { tenantId: user.tenantId! }, select: { id: true, firstNameEn: true } });
    await login(page, ADMIN);
    await expect(page.getByTestId("nav-quality-feedback")).toBeVisible();
    await expect(page.getByTestId("nav-quality-licences")).toBeVisible();
    await expect(page.getByTestId("nav-branch-hours")).toHaveCount(0); // CM03 flag is launch-locked OFF: the live pilot sees no change
    await expect(page.getByTestId("nav-insurance-v2")).toHaveCount(0); // CM06 flag is launch-locked OFF
    await expect(page.getByTestId("nav-retention")).toHaveCount(0); // CM09 flag is launch-locked OFF
    await page.goto(`/patients/${patient.id}`);
    await expect(page.getByText(patient.firstNameEn).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("patient-profile-v2")).toHaveCount(0); // CM04 flag is launch-locked OFF: the patient page is unchanged
    await page.goto("/reports");
    await expect(page.getByTestId("reports-exports")).toBeVisible();
    await expect(page.getByTestId("accountant-export")).toHaveCount(0); // CM10 flag is launch-locked OFF
    await page.getByTestId("nav-quality-feedback").click();
    await expect(page.getByTestId("quality-page")).toBeVisible();
    await page.getByTestId("nav-quality-licences").click();
    await expect(page.getByTestId("credential-alerts-page")).toBeVisible();
    await page.getByTestId("nav-quality-data-requests").click();
    await expect(page.getByTestId("data-requests-page")).toBeVisible();
    const before = await prisma.patientDataRequest.count({ where: { tenantId: user.tenantId! } });
    await page.locator("#dsr-patient").fill(patient.firstNameEn.slice(0, 4));
    await page.getByTestId("nurse-patient-option").first().click();
    await page.getByRole("button", { name: /Log request|تسجيل الطلب/ }).click();
    await expect(page.getByTestId("data-request").first()).toBeVisible();
    expect(await prisma.patientDataRequest.count({ where: { tenantId: user.tenantId! } })).toBe(before + 1);
    await prisma.patientDataRequest.deleteMany({ where: { tenantId: user.tenantId!, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } });
  });

  test("insurance checks: the manager records a payer's answer for a patient (MANUAL payer)", async ({ page }) => {
    const ADMIN = "admin@drahmedshall.com";
    const user = await prisma.user.findFirstOrThrow({ where: { email: ADMIN }, select: { tenantId: true } });
    const tenantId = user.tenantId!;
    const payer = await prisma.payerCompany.create({ data: { tenantId, nameEn: `E2E TPA ${Date.now()}`, nameAr: "تجربة" } });
    const patient = await prisma.patient.findFirstOrThrow({ where: { tenantId }, select: { id: true, firstNameEn: true } });
    try {
      await login(page, ADMIN);
      await page.getByTestId("nav-quality-insurance").click();
      await expect(page.getByTestId("insurance-page")).toBeVisible();
      await page.locator("#ins-patient").fill(patient.firstNameEn.slice(0, 4));
      await page.getByTestId("nurse-patient-option").first().click();
      await page.locator("#ins-payer").selectOption(payer.id);
      await page.getByRole("button", { name: /Record answer|تسجيل الرد/ }).click();
      await expect(page.getByTestId("ins-eligibility").first()).toBeVisible();
      expect(await prisma.insuranceEligibilityCheck.count({ where: { tenantId, payerCompanyId: payer.id } })).toBe(1);
    } finally {
      await prisma.insuranceEligibilityCheck.deleteMany({ where: { tenantId, payerCompanyId: payer.id } });
      await prisma.payerCompany.delete({ where: { id: payer.id } });
    }
  });

  test("patient forms: the manager writes and approves a form; the patient signs it on the tablet and through a one-use home link", async ({ page, browser }) => {
    const ADMIN = "admin@drahmedshall.com";
    const user = await prisma.user.findFirstOrThrow({ where: { email: ADMIN }, select: { tenantId: true } });
    const tenantId = user.tenantId!;
    const patient = await prisma.patient.findFirstOrThrow({ where: { tenantId }, select: { id: true, firstNameEn: true } });
    const title = `E2E intake ${Date.now()}`;
    try {
      await login(page, ADMIN);
      await page.getByTestId("nav-quality-forms").click();
      await page.getByRole("button", { name: /New form|نموذج جديد/ }).click();
      await page.locator("#frm-te").fill(title);
      await page.locator("#frm-ta").fill("استقبال تجريبي");
      await page.locator("#frm-le-0").fill("Reason for the visit");
      await page.locator("#frm-la-0").fill("سبب الزيارة");
      await page.getByRole("button", { name: /Save draft|حفظ المسودة/ }).click();
      const row = page.getByTestId("form-template").filter({ hasText: title });
      await row.getByRole("button", { name: /^Approve$|^اعتماد$/ }).click();
      await row.getByRole("link", { name: /Fill at the clinic|الملء في العيادة/ }).click();
      await page.locator("#fill-patient").fill(patient.firstNameEn.slice(0, 4));
      await page.getByTestId("nurse-patient-option").first().click();
      await page.locator("#tab-q1").fill("Back pain");
      await page.locator("#tab-signer").fill("Test Signer");
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: /Sign and send|التوقيع والإرسال/ }).click();
      await expect(page.getByRole("status").filter({ hasText: /signed|توقيع/ })).toBeVisible();

      await page.goto("/quality/forms");
      const row2 = page.getByTestId("form-template").filter({ hasText: title });
      await row2.getByRole("button", { name: /Send to patient|إرسال للمريض/ }).click();
      await row2.locator("input[id^='send-']").fill(patient.firstNameEn.slice(0, 4));
      await page.getByTestId("nurse-patient-option").first().click();
      await row2.getByRole("button", { name: /Create link|إنشاء رابط/ }).click();
      const url = (await page.getByTestId("form-link").textContent())!.trim();
      const phone = await browser.newPage();
      await phone.goto(new URL(url).pathname);
      await expect(phone.getByTestId("public-form-page")).toBeVisible();
      await expect(phone.getByText(patient.firstNameEn)).toHaveCount(0);
      await phone.locator("#pub-q1").fill("Knee pain");
      await phone.locator("#pub-signer").fill("Test Signer");
      await phone.getByRole("checkbox").check();
      await phone.getByRole("button", { name: /Sign and send|التوقيع والإرسال/ }).click();
      await expect(phone.getByRole("status")).toBeVisible();
      await phone.reload();
      await expect(phone.getByRole("alert")).toBeVisible();
      await phone.close();
      const tpl = await prisma.clinicFormTemplate.findFirstOrThrow({ where: { tenantId, titleEn: title } });
      const subs = await prisma.clinicFormSubmission.findMany({ where: { tenantId, templateId: tpl.id }, orderBy: { submittedAt: "asc" } });
      expect(subs.map((s) => s.channel)).toEqual(["CLINIC_TABLET", "HOME_LINK"]);
    } finally {
      const tpl = await prisma.clinicFormTemplate.findMany({ where: { tenantId, titleEn: title }, select: { id: true } });
      await prisma.clinicFormSubmission.deleteMany({ where: { tenantId, templateId: { in: tpl.map((x) => x.id) } } });
      await prisma.clinicFormLink.deleteMany({ where: { tenantId, templateId: { in: tpl.map((x) => x.id) } } });
      await prisma.clinicFormTemplate.deleteMany({ where: { tenantId, titleEn: title } });
    }
  });

  test("a doctor of the demo practice does not see the manager pages in the menu", async ({ page }) => {
    await login(page, OWNER);
    await expect(page.getByTestId("nav-group-classes")).toBeVisible();
    await expect(page.getByTestId("nav-quality-feedback")).toHaveCount(0);
  });
});
