import { BadRequestException } from "@nestjs/common";
import { Gender, type Prisma } from "@prisma/client";
import { getOperatingSettings } from "../org-settings/operating-settings.contract";

export const PATIENT_PROFILE_INCOMPLETE = "PATIENT_PROFILE_INCOMPLETE";

type PatientLookup = Pick<Prisma.TransactionClient, "patient" | "orgOperatingSettings">;

/** Check-in, encounter create, and appointment complete require a finished patient registration (emergency registrations are exempt: care is never blocked). */
export async function assertPatientProfileComplete(
  db: PatientLookup,
  tenantId: string,
  patientId: string,
): Promise<void> {
  const patient = await db.patient.findFirst({
    where: { id: patientId, tenantId, deletedAt: null },
    select: { profileComplete: true, isEmergency: true, dob: true, gender: true },
  });
  if (!patient) {
    throw new BadRequestException("Invalid patient");
  }
  // An emergency registration never blocks care: staff reconcile it with a full record later.
  if (!patient.profileComplete && !patient.isEmergency) {
    throw new BadRequestException({
      code: PATIENT_PROFILE_INCOMPLETE,
      message: "Complete the patient profile before this clinical action.",
      messageKey: "errors.patientProfileIncomplete",
    });
  }
  if (!patient.isEmergency && (patient.dob === null || patient.gender === Gender.UNKNOWN) && (await getOperatingSettings(db, tenantId)).clinicalActionsRequireDateOfBirthAndSex) {
    throw new BadRequestException({
      code: PATIENT_PROFILE_INCOMPLETE,
      message: "Record the patient's date of birth and sex before this clinical action.",
      messageKey: "errors.patientProfileIncomplete",
    });
  }
}
