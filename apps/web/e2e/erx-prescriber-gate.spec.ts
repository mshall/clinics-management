import { expect, test } from "@playwright/test";
import { apiSignup, API } from "./quick-setup-helpers";
import { prisma } from "./nurse-fixtures";

/** ERX P0-2 on a NEW organisation (ENFORCE by default): an unverified doctor cannot sign a prescription; once verified they can, and the issued Rx is a snapshot. */
test.describe("ERX P0 prescriber gate on a new organisation", () => {
  test("new org defaults to ENFORCE; unverified doctor gets 403 PRACTITIONER_NOT_VERIFIED; verified doctor signs and prints v1", async ({ request }) => {
    const org = await apiSignup(request, { label: "ERX Gate" });
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: org.tenantId }, select: { erxRequireVerifiedPrescriber: true } });
    expect(tenant.erxRequireVerifiedPrescriber).toBe("ENFORCE");

    const patient = await prisma.patient.create({ data: { tenantId: org.tenantId, mrn: `ERXG-${Date.now()}`, firstNameEn: "Gate", lastNameEn: "Patient", gender: "UNKNOWN", phone: "+201055500777" } });
    const enc = await prisma.encounter.create({
      data: { tenantId: org.tenantId, clinicId: org.clinicId, patientId: patient.id, clinicianId: org.userId, visitType: "Office visit", medications: { create: { tenantId: org.tenantId, drugName: "Panadol 500mg", dosage: "1 tab", quantity: 20, quantityUnit: "tablet" } } },
    });
    const h = { Authorization: `Bearer ${org.accessToken}` };

    const blocked = await request.post(`${API}/encounters/${enc.id}/finalize`, { headers: h });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).errorCode).toBe("PRACTITIONER_NOT_VERIFIED");

    // Fixture: verify the test doctor in setup (the gate itself is never weakened).
    await prisma.clinicianVerification.upsert({
      where: { userId: org.userId },
      create: { userId: org.userId, tenantId: org.tenantId, status: "VERIFIED", syndicateNumber: "E2E-1", verifiedAt: new Date(), nextReverifyAt: new Date(Date.now() + 365 * 86_400_000) },
      update: { status: "VERIFIED", nextReverifyAt: new Date(Date.now() + 365 * 86_400_000) },
    });
    const ok = await request.post(`${API}/encounters/${enc.id}/finalize`, { headers: h });
    expect(ok.ok(), await ok.text()).toBeTruthy();
    const printed = await request.post(`${API}/encounters/${enc.id}/prescription/print`, { headers: h });
    expect(printed.ok(), await printed.text()).toBeTruthy();
    const body = (await printed.json()) as { version: number; digestShort: string; legacy?: boolean };
    expect(body.version).toBe(1);
    expect(body.digestShort).toMatch(/^[0-9a-f]{12}$/);
    expect(body.legacy).toBeFalsy();

    await prisma.encounter.delete({ where: { id: enc.id } });
    await prisma.patient.delete({ where: { id: patient.id } });
  });
});
