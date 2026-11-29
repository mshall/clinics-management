import { expect, test } from "@playwright/test";
import { apiSignup, signIn } from "./quick-setup-helpers";
import { prisma } from "./nurse-fixtures";

/** ERX P1-7: the doctor types quantity, unit and refills in the encounter medication form; they reach the API as entered, in English and in Arabic (RTL). */
test.describe("ERX P1-7 medication quantity and refills form", () => {
  for (const lang of ["en", "ar"] as const) {
    test(`quantity, unit and refills as entered (${lang})`, async ({ page, request }) => {
      const org = await apiSignup(request, { label: `ERX Qty ${lang}` });
      const patient = await prisma.patient.create({ data: { tenantId: org.tenantId, mrn: `ERXQ-${Date.now()}-${lang}`, firstNameEn: "Qty", lastNameEn: "Patient", gender: "UNKNOWN", phone: "+201055500888" } });
      const enc = await prisma.encounter.create({ data: { tenantId: org.tenantId, clinicId: org.clinicId, patientId: patient.id, clinicianId: org.userId, visitType: "Office visit" } });
      await page.addInitScript((l) => { try { localStorage.setItem("cms_locale", l); document.cookie = `cms_locale=${l}; Path=/`; } catch { /* storage unavailable */ } }, lang);
      await signIn(page, org);
      await page.goto(`/encounters/${enc.id}`);
      if (lang === "ar") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

      const qty = page.getByTestId("rx-quantity");
      await expect(qty).toBeVisible({ timeout: 60_000 });
      await expect(qty).toHaveAttribute("dir", "ltr");

      // invalid refills disables the add button and shows the alert
      await qty.fill("21");
      await page.getByTestId("rx-refills").fill("99");
      await expect(page.getByTestId("rx-quantity-hint")).toHaveAttribute("role", "alert");
      await expect(page.getByRole("button", { name: lang === "ar" ? "إضافة دواء" : "Add medication" })).toBeDisabled();
      await page.getByTestId("rx-refills").fill("");

      await page.getByTestId("drug-name-input").fill("Amoxicillin 500mg");
      await page.getByTestId("rx-quantity-unit").fill(lang === "ar" ? "كبسولة" : "capsule");
      await page.getByTestId("rx-refills").fill(lang === "ar" ? "٢" : "2");
      await qty.fill(lang === "ar" ? "٢١" : "21");
      const addBtn = page.getByRole("button", { name: lang === "ar" ? "إضافة دواء" : "Add medication" });
      await addBtn.click();
      await expect(page.getByTestId("med-quantity")).toContainText(lang === "ar" ? "كبسولة" : "capsule", { timeout: 30_000 });
      await expect(page.getByTestId("med-refills")).toBeVisible();

      const row = await prisma.encounterMedication.findFirstOrThrow({ where: { encounterId: enc.id } });
      expect(row.quantity).toBe(21);
      expect(row.quantityUnit).toBe(lang === "ar" ? "كبسولة" : "capsule");
      expect(row.refills).toBe(2);
      await expect(qty).toHaveValue(""); // form reset after add
    });
  }
});
