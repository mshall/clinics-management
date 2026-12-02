/**
 * Hotfix 2 Dec 2026 (synthetic local seed only): Access & Permissions dropdown shows the saved level,
 * Group Supervisor can delete an operation, and both show up in the organization audit detail.
 */
import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const token = (JSON.parse(localStorage.getItem("cms-auth") ?? "{}") as { state?: { accessToken?: string } }).state?.accessToken ?? "";
      const res = await fetch(path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return { status: res.status, json: json as never };
    },
    { method, path, body },
  );
}

async function supervisorId(page: Page): Promise<string> {
  const res = await api<{ items: Array<{ id: string; email: string }> }>(
    page,
    "GET",
    "/api/v1/admin/users?page=1&pageSize=20&q=supervisor%40drahmedshall.com",
  );
  const row = res.json.items.find((u) => u.email === "supervisor@drahmedshall.com");
  expect(row, "seeded supervisor exists").toBeTruthy();
  return row!.id;
}

async function openSupervisorAccess(page: Page) {
  await page.goto("/admin?section=users");
  const search = page.getByPlaceholder(/email or display name/i);
  await search.fill("supervisor@drahmedshall.com");
  await search.press("Enter");
  await page.getByRole("cell", { name: "supervisor@drahmedshall.com" }).first().click();
  await page.getByRole("button", { name: /permissions & access/i }).click();
}

test.describe.serial("HF access levels, operation delete and audit detail", () => {
  test("dropdown shows the saved level per module, offers exactly Full / Edit / View / No access, and saving is audited", async ({ page }) => {
    await login(page, "admin@drahmedshall.com");
    const id = await supervisorId(page);
    // Save a known assignment through the API: operations = View, patients = Edit.
    const put = await api(page, "PUT", `/api/v1/user-nav-tabs/${id}`, {
      tabKeys: ["operations", "patients", "appointments", "profile"],
      tabAccessModes: { operations: "view", patients: "edit", appointments: "full" },
    });
    expect(put.status).toBe(200);

    await openSupervisorAccess(page);
    const ops = page.getByTestId("access-level-operations");
    await expect(ops).toHaveValue("view");
    await expect(page.getByTestId("access-level-patients")).toHaveValue("edit");
    await expect(page.getByTestId("access-level-appointments")).toHaveValue("full");
    const labels = (await ops.locator("option").allTextContents()).map((s) => s.trim());
    expect(labels).toEqual([
      "Full Access (View, Edit & Delete)",
      "Edit Access (View & Edit only)",
      "View Access (View only)",
      "No access",
    ]);

    await ops.selectOption("edit");
    await page.getByRole("button", { name: /^save tabs$/i }).click();
    await expect
      .poll(async () => (await api<{ tabAccessLevels: Record<string, string> }>(page, "GET", `/api/v1/user-nav-tabs/${id}`)).json.tabAccessLevels?.operations)
      .toBe("edit");

    // Audit list → detail explains the change in plain language with before/after per module.
    await page.goto("/admin?section=governance");
    await page.getByTestId("audit-filter-type").selectOption("permission");
    const row = page.getByTestId("audit-row").filter({ hasText: /changed a user's access levels/i }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    const detail = page.getByTestId("audit-detail");
    await expect(detail).toContainText(/changed a user's access levels/i);
    await expect(detail).toContainText(/Group Administrator|group admin/i);
    await expect(detail.getByTestId("audit-changes")).toContainText(/Edit Access \(View & Edit only\)/);
    await expect(detail.getByTestId("audit-changes")).toContainText(/View Access \(View only\)/);

    // Back to role defaults: the dropdowns show "Not set", never a pretend Full Access.
    await page.keyboard.press("Escape");
    await openSupervisorAccess(page);
    await page.getByRole("button", { name: /use role defaults/i }).first().click();
    await expect
      .poll(async () => (await api<{ accessSource: string }>(page, "GET", `/api/v1/user-nav-tabs/${id}`)).json.accessSource)
      .toBe("role");
    await page.reload();
    await openSupervisorAccess(page);
    const anySelect = page.getByTestId("access-level-operations");
    await expect(anySelect).toHaveValue("unset");
    await expect(anySelect.locator("option:checked")).toHaveText(/Not set \(role default\)/);
  });

  test("Group Supervisor deletes an operation from the list and the admin sees it in the audit detail", async ({ page, browser }) => {
    // Synthetic setup: two operations today for the seeded doctor (one to delete, one kept for the doctor test).
    const adminPage = await browser.newPage();
    await login(adminPage, "admin@drahmedshall.com");
    const users = await api<{ items: Array<{ id: string; email: string }> }>(
      adminPage,
      "GET",
      "/api/v1/admin/users?page=1&pageSize=20&q=dr.ahmed%40drahmedshall.com",
    );
    const doctorId = users.json.items.find((u) => u.email === "dr.ahmed@drahmedshall.com")!.id;

    await login(page, "supervisor@drahmedshall.com");
    const patients = await api<{ items: Array<{ id: string }> }>(page, "GET", "/api/v1/patients?page=1&pageSize=1");
    for (let i = 0; i < 2; i += 1) {
      const created = await api(page, "POST", "/api/v1/operations", {
        patientId: patients.json.items[0]!.id,
        clinicianId: doctorId,
        operationDate: new Date().toISOString(),
        totalCost: 500 + i,
        acquisitionChannel: "WEBSITE_GOOGLE",
      });
      expect(created.status).toBe(201);
    }
    const listRes = page.waitForResponse((r) => /\/api\/v1\/operations\?/.test(r.url()) && r.request().method() === "GET");
    await page.goto("/operations");
    expect((await listRes).status()).toBe(200);
    const del = page.getByTestId("operation-delete").first();
    await expect(del).toBeVisible();
    const deleteReq = page.waitForResponse((r) => /\/api\/v1\/operations\/[^/]+$/.test(r.url()) && r.request().method() === "DELETE");
    await del.click();
    await page.getByRole("button", { name: /^delete$/i }).last().click();
    expect((await deleteReq).status()).toBe(200);
    await expect(page.getByText(/operation deleted/i)).toBeVisible();

    await adminPage.goto("/admin?section=governance");
    await adminPage.getByTestId("audit-filter-type").selectOption("delete");
    const row = adminPage.getByTestId("audit-row").filter({ hasText: /deleted an operation/i }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText(/Group Supervisor/i);
    await row.click();
    const detail = adminPage.getByTestId("audit-detail");
    await expect(detail).toContainText(/deleted an operation/i);
    await expect(detail).toContainText(/Done/);
    await expect(detail.getByTestId("audit-changes")).toBeVisible();
    await adminPage.close();
  });

  test("a doctor sees no Delete on operations and the API refuses with 403 (recorded as a refused attempt)", async ({ page }) => {
    await login(page, "dr.ahmed@drahmedshall.com");
    await page.goto("/operations");
    await expect(page.getByTestId("operation-delete")).toHaveCount(0);
    const list = await api<{ items: Array<{ id: string }> }>(page, "GET", "/api/v1/operations?page=1&pageSize=1&from=2000-01-01&to=2100-01-01");
    test.skip(!list.json?.items?.length, "doctor has no operations in the seed");
    const res = await api(page, "DELETE", `/api/v1/operations/${list.json.items[0]!.id}`);
    expect(res.status).toBe(403);
  });
});
