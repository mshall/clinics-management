-- CM11 (founder-approved, flag clinic.prearrival_checkin OFF): one secret e-check-in row per appointment.
-- Additive. Reminders and the front desk are unchanged while the flag is OFF.
CREATE TABLE "AppointmentPrearrival" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appointmentId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenCiphertext" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "detailsConfirmedAt" TIMESTAMP(3),
    "consentSignedAt" TIMESTAMP(3),
    "consentSignerName" TEXT,
    "onMyWayAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AppointmentPrearrival_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AppointmentPrearrival_appointmentId_key" ON "AppointmentPrearrival"("appointmentId");
CREATE UNIQUE INDEX "AppointmentPrearrival_tokenHash_key" ON "AppointmentPrearrival"("tokenHash");
CREATE INDEX "AppointmentPrearrival_tenantId_idx" ON "AppointmentPrearrival"("tenantId");
ALTER TABLE "AppointmentPrearrival" ADD CONSTRAINT "AppointmentPrearrival_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
