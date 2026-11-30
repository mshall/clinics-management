import { ForbiddenException } from "@nestjs/common";
import type { PrismaService } from "../prisma/prisma.service";
import { actorMay } from "./relationship-policy";

/**
 * Who booked: when someone other than the patient books (a guardian, caregiver or other related patient), they need an active BOOK_APPOINTMENTS grant for that patient.
 * The patient stays `Appointment.patientId`; this only records who booked and in which relationship (`bookedByPatientId`, `bookedByRelation`).
 * Sharing a phone or a household never grants anything.
 */
export async function resolveBookedBy(prisma: PrismaService, tenantId: string, patientId: string, bookedByPatientId: string | undefined | null, now = new Date()): Promise<{ bookedByPatientId: string | null; bookedByRelation: string | null }> {
  const by = bookedByPatientId?.trim();
  if (!by || by === patientId) return { bookedByPatientId: null, bookedByRelation: null };
  const links = await prisma.patientFamilyLink.findMany({ where: { tenantId, fromPatientId: by, toPatientId: patientId, revokedAt: null } });
  const r = actorMay(links, by, patientId, "BOOK_APPOINTMENTS", now);
  if (!r.allowed) throw new ForbiddenException({ code: "RELATIONSHIP_SCOPE_NOT_GRANTED", message: "This person may not book for this patient", reason: r.code });
  return { bookedByPatientId: by, bookedByRelation: r.relation };
}
