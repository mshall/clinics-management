import { expect, test } from "@playwright/test";
import { API, apiSignup, checklist, signIn } from "./quick-setup-helpers";

/**
 * OB-22: clinic.onboarding_provider_policy is launch-locked OFF, so a fresh clinic's ON-04 checklist is exactly as before the E09 change: no provider-policy
 * strip, no document-reading action, and the document-reading route answers 403 FEATURE_DISABLED.
 */
test.describe("OB-22 provider policy OFF", () => {
  test.setTimeout(120_000);
  test("the checklist shows no provider-policy strip and the document route is refused", async ({ page, request }) => {
    const fresh = await apiSignup(request, { label: "OB22" });
    const res = await request.post(`${API}/onboarding/document-intelligence`, { headers: { Authorization: `Bearer ${fresh.accessToken}` }, data: { documentRef: "d1", mimeType: "application/pdf", byteLength: 48000 } });
    expect(res.status()).toBe(403);
    expect(await res.text()).toContain("FEATURE_DISABLED");
    await signIn(page, fresh);
    await page.goto("/onboarding");
    await expect(checklist(page)).toBeVisible();
    await expect(page.getByTestId("setup-progressbar")).toBeVisible();
    await expect(page.getByTestId("setup-provider-policy")).toHaveCount(0);
    await expect(page.getByTestId("setup-doc-intel")).toHaveCount(0);
    await expect(page.getByTestId("setup-application")).toHaveCount(0); // wave 3 clinic.onboarding_engine is launch-locked OFF
  });
});
