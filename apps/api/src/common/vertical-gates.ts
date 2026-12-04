import { activePacksFor } from "../feature-flags/feature-flags.service";
import { requireFeature } from "../feature-flags/require-feature";
import type { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import type { PrismaService } from "../prisma/prisma.service";

type Db = Pick<PrismaService, "tenant" | "user" | "tenantEntitlementOverride">;

/**
 * Wave 2: Nurse and Physio adoption of existing Clinic capabilities (S02 waitlist, S15 telehealth). The vertical flag applies only to the vertical's own work:
 *  - a NURSE-edition organisation: its Nurse flag (nurse.telehealth);
 *  - a physiotherapist's work in an organisation that enabled pack_physio: the physio flag (clinic.physio_waitlist, clinic.physio_telehealth).
 * A general clinic, and a physio-pack clinic's doctors, never reach these checks: no change for them.
 */
export async function assertVerticalFeature(prisma: Db, flags: FeatureFlagsService | undefined, tenantId: string, clinicianId: string | null | undefined, keys: { nurse?: string; physio?: string }) {
  if (!flags) return;
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
  if (t?.edition === "NURSE") {
    if (keys.nurse) await requireFeature(flags, tenantId, keys.nurse);
    return;
  }
  if (!keys.physio || !clinicianId) return;
  const u = await prisma.user.findFirst({ where: { id: clinicianId, tenantId }, select: { profession: true } });
  if (u?.profession !== "PHYSIOTHERAPIST") return;
  if (!(await activePacksFor(prisma, tenantId)).includes("pack_physio")) return;
  await requireFeature(flags, tenantId, keys.physio);
}
