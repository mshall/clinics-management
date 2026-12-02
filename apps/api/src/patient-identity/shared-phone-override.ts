import type { PrismaService } from "../prisma/prisma.service";
import { MIN_PHONE_DIGITS, normalizePhoneDigits } from "../patients/patient-phone.contract";
import { canonicalPhone, isSamePersonOnSharedPhone, type NamedPerson } from "./identity-core";

/**
 * Staff said "this is a different person on a shared phone". Allowed only when NO chart already on that phone is the same person
 * (names agree and no sex conflict): one household phone may carry several people, never the same person twice.
 */
export async function sharedPhoneOverrideAllowed(
  prisma: PrismaService,
  tenantId: string,
  phone: string,
  incoming: NamedPerson,
  excludePatientId?: string,
): Promise<boolean> {
  const canon = (v: string) => normalizePhoneDigits(canonicalPhone(v) ?? v);
  const digits = canon(phone);
  if (digits.length < MIN_PHONE_DIGITS) return true;
  const tail = digits.length >= 9 ? digits.slice(-9) : digits;
  const rows = await prisma.patient.findMany({
    where: { tenantId, deletedAt: null, phone: { contains: tail }, ...(excludePatientId ? { NOT: { id: excludePatientId } } : {}) },
    select: { phone: true, gender: true, firstNameEn: true, lastNameEn: true, firstNameAr: true, lastNameAr: true },
    take: 50,
  });
  return !rows.some((r) => canon(r.phone) === digits && isSamePersonOnSharedPhone(r, incoming));
}
