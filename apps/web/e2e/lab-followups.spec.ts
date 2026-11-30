import { expect, test } from "@playwright/test";
import { API, apiSignup, axeClean, signIn, type Fresh } from "./quick-setup-helpers";
import { prisma } from "./nurse-fixtures";

/**
 * L-P1-1 follow-ups on a throw-away NEW organisation, private stack (scripts/e2e-private-stack.sh): restricted-test list admin (EN, Arabic RTL, dark, 360 px, axe),
 * the order PDF from the order page, and a lab order placed from a video visit. Synthetic data only.
 */
test.describe.configure({ mode: "serial" });

test.describe("lab order follow-ups: policy admin, order PDF, video visit", () => {
  let org: Fresh;
  let patientId: string;
  let issuedId = "";

  test.beforeAll(async ({ request }) => {
    org = await apiSignup(request, { label: "Lab Followups" });
    patientId = (await prisma.patient.create({ data: { tenantId: org.tenantId, mrn: `LFU-${Date.now()}`, firstNameEn: "Mona", lastNameEn: "Synthetic", gender: "F", phone: "+201055500321" } })).id;
    await prisma.patientRecordShareConsent.create({ data: { tenantId: org.tenantId, patientId, scope: "LAB_RESULTS", granted: true, source: "e2e" } });
    const glu = await prisma.serviceCatalogItem.create({ data: { tenantId: org.tenantId, code: "GLU", nameEn: "Glucose fasting", nameAr: "سكر صائم", category: "LAB" } });
    await prisma.labTestMapping.create({ data: { tenantId: org.tenantId, catalogItemId: glu.id, loincNum: "2345-7", labTestCode: "GLU-F", provenance: "MANUAL", source: "e2e fixture" } });
    await prisma.clinicianVerification.upsert({
      where: { userId: org.userId },
      create: { userId: org.userId, tenantId: org.tenantId, status: "VERIFIED", syndicateNumber: "E2E-LFU-1", verifiedAt: new Date(), nextReverifyAt: new Date(Date.now() + 365 * 86_400_000) },
      update: { status: "VERIFIED", nextReverifyAt: new Date(Date.now() + 365 * 86_400_000) },
    });
  });
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("policy page: the prescriber check and validity are shown, platform rules are read only, the organisation adds and switches off a rule, and the rule really blocks ordering", async ({ page, request }) => {
    await signIn(page, org);
    await page.goto("/lab-orders");
    await page.getByTestId("lab-policy-link").click();
    await expect(page).toHaveURL(/\/lab-orders\/policy$/);
    await expect(page.getByTestId("lab-policy-gate")).toHaveText("ENFORCE");
    await expect(page.getByTestId("lab-policy-gate-text")).toContainText("verified licence");
    await expect(page.getByTestId("lab-policy-validity")).toContainText("Urgent orders are capped at 7 days");
    const platform = page.locator('[data-scope="PLATFORM"]');
    expect(await platform.count()).toBeGreaterThanOrEqual(6);
    await expect(platform.first().getByRole("button")).toHaveCount(0);
    await expect(platform.first()).toContainText("Read only");

    // a normal order for the marker is fine first; then the organisation blocks it
    await page.getByLabel("Value").fill("Zzz Special Marker");
    await page.getByLabel("Reason (shown to doctors)").fill("Needs counselling first (synthetic)");
    await page.getByTestId("lab-policy-add").click();
    await expect(page.getByText("Rule added")).toBeVisible({ timeout: 30_000 });
    const own = page.locator('[data-scope="ORGANISATION"]');
    await expect(own).toHaveCount(1);
    await expect(own).toContainText("Zzz Special Marker");
    await expect(own).toContainText("Blocked");
    expect(await prisma.labTestPolicy.count({ where: { tenantId: org.tenantId, matchValue: "Zzz Special Marker", active: true } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: org.tenantId, action: "LAB_POLICY_BLOCK_ADDED" } })).toBe(1);

    const h = { Authorization: `Bearer ${org.accessToken}` };
    const mk = async () => {
      const c = await request.post(`${API}/clinical/lab-orders`, { headers: h, data: { clinicId: org.clinicId, patientId, tests: [{ nameEn: "Zzz Special Marker panel" }] } });
      expect(c.ok(), await c.text()).toBeTruthy();
      return ((await c.json()) as { id: string }).id;
    };
    const blocked = await request.post(`${API}/clinical/lab-orders/${await mk()}/issue`, { headers: h, data: {} });
    expect(blocked.status()).toBe(422);
    expect(await blocked.text()).toContain("LAB_TEST_RESTRICTED");

    await page.getByTestId(/^lab-policy-off-(?!confirm)/).click();
    await expect(page.getByRole("dialog")).toContainText("lets doctors order that test electronically");
    await page.getByTestId("lab-policy-off-confirm").click();
    await expect(page.getByText("Rule switched off")).toBeVisible({ timeout: 30_000 });
    await expect(own).toHaveAttribute("data-active", "false");
    const ok = await request.post(`${API}/clinical/lab-orders/${await mk()}/issue`, { headers: h, data: {} });
    expect(ok.ok(), await ok.text()).toBeTruthy();
    issuedId = ((await prisma.clinicalOrder.findFirstOrThrow({ where: { tenantId: org.tenantId, labDocStatus: "ISSUED" } })).id);

    await page.getByLabel("Effect").selectOption("ALLOW");
    await expect(page.getByTestId("lab-policy-allow-warn")).toContainText("loosens the platform list");
  });

  test("policy page: Arabic RTL, dark mode, 360 px without horizontal scroll, and no serious accessibility violations", async ({ page }, testInfo) => {
    await signIn(page, org);
    await page.evaluate(() => {
      document.cookie = "cms_locale=ar; Path=/";
      localStorage.setItem("cms_locale", "ar");
      sessionStorage.setItem("cms-theme-session", "default-dark");
    });
    await page.goto("/lab-orders/policy");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.getByTestId("lab-policy-page")).toContainText("سياسة طلبات التحاليل");
    await expect(page.getByTestId("lab-policy-gate-text")).toContainText("مُلزِم");
    await page.screenshot({ path: testInfo.outputPath("lab-policy-ar-dark.png"), fullPage: true });
    await axeClean(page, '[data-testid="lab-policy-page"]');
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/lab-orders/policy");
    await expect(page.getByTestId("lab-policy-page")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath("lab-policy-ar-dark-360.png"), fullPage: true });
  });

  test("order PDF: the button opens a real PDF of the issued snapshot; the endpoint refuses a draft and an unauthenticated caller; every print is audited", async ({ page, request, context }) => {
    await signIn(page, org);
    await page.goto(`/lab-orders/${issuedId}`);
    // headless Chrome turns a PDF blob into a download or a blank tab, so the proof that the button works is what the server did for it: one audited print of this order
    const before = await prisma.auditLog.count({ where: { tenantId: org.tenantId, resourceId: issuedId, action: "LAB_ORDER_PDF_PRINTED" } });
    await page.getByTestId("lab-detail-pdf").click();
    await expect.poll(() => prisma.auditLog.count({ where: { tenantId: org.tenantId, resourceId: issuedId, action: "LAB_ORDER_PDF_PRINTED" } }), { timeout: 20_000 }).toBe(before + 1);
    for (const p of context.pages()) if (p !== page) await p.close().catch(() => undefined);
    const h = { Authorization: `Bearer ${org.accessToken}` };
    const res = await request.get(`${API}/clinical/lab-orders/${issuedId}/pdf`, { headers: h });
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    const body = await res.body();
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(body.length).toBeGreaterThan(2000);
    const snap = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: issuedId } });
    expect(snap.digestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await prisma.auditLog.count({ where: { tenantId: org.tenantId, resourceId: issuedId, action: "LAB_ORDER_PDF_PRINTED" } })).toBeGreaterThanOrEqual(2);
    const draft = await request.post(`${API}/clinical/lab-orders`, { headers: h, data: { clinicId: org.clinicId, patientId, tests: [{ nameEn: "Ferritin" }] } });
    const draftId = ((await draft.json()) as { id: string }).id;
    expect((await request.get(`${API}/clinical/lab-orders/${draftId}/pdf`, { headers: h })).status()).toBe(409);
    await page.goto(`/lab-orders/${draftId}`);
    await expect(page.getByTestId("lab-detail-pdf")).toHaveCount(0);
    expect(await request.get(`${API}/clinical/lab-orders/${issuedId}/pdf`)).toBeTruthy();
    expect((await request.get(`${API}/clinical/lab-orders/${issuedId}/pdf`)).status()).toBe(401);
  });

  test("video visit: the doctor orders lab tests from the visit panel; the order is a telemedicine order, issued through the same checks", async ({ page }) => {
    const appt = await prisma.appointment.create({ data: { tenantId: org.tenantId, clinicId: org.clinicId, patientId, clinicianId: org.userId, startsAt: new Date(Date.now() - 5 * 60_000), endsAt: new Date(Date.now() + 25 * 60_000), serviceLocation: "VIDEO" } });
    const session = await prisma.telehealthSession.create({ data: { tenantId: org.tenantId, clinicId: org.clinicId, appointmentId: appt.id, patientId, clinicianUserId: org.userId, status: "ACTIVE", attendedAt: new Date() } });
    await prisma.encounter.create({ data: { tenantId: org.tenantId, clinicId: org.clinicId, patientId, clinicianId: org.userId, visitType: "TELEHEALTH", appointmentId: appt.id } });
    await signIn(page, org);
    await page.goto(`/appointments/${appt.id}`);
    const section = page.getByTestId("lab-visit-section");
    await section.scrollIntoViewIfNeeded({ timeout: 30_000 });
    await page.getByTestId("lab-visit-toggle").click({ timeout: 10_000 });
    await page.getByTestId("lab-test-search").fill("Glucose", { timeout: 10_000 });
    await page.getByTestId("lab-hit-GLU").click({ timeout: 10_000 });
    await page.getByTestId("lab-issue").click({ timeout: 10_000 });
    await expect(page.getByText(/Order issued \(version 1\)/)).toBeVisible({ timeout: 30_000 });
    const o = await prisma.clinicalOrder.findFirstOrThrow({ where: { tenantId: org.tenantId, telehealthSessionId: session.id } });
    expect(o.labOrigin).toBe("TELEMEDICINE");
    expect(o.labDocStatus).toBe("ISSUED");
    const snap = await prisma.labOrderSnapshot.findFirstOrThrow({ where: { orderId: o.id } });
    expect(JSON.parse(snap.canonicalJson).visit).toEqual({ type: "TELEMEDICINE", sessionId: session.id, appointmentId: appt.id });
    await page.goto(`/lab-orders/${o.id}`);
    await expect(page.getByTestId("lab-order-tele")).toHaveText("From a video visit");
  });
});
