import { MessageChannel } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";
import { messagingPurposeCode, publishConsentChange } from "../compliance/consent-events.service";
import { defaultConsentGranted, MESSAGING_CONSENT_MARKETING, MESSAGING_CONSENT_TRANSACTIONAL } from "./messaging-consent.constants";

/**
 * G-P0-02: the one write path for a MessagingConsent row. The row and its PatientConsentGranted/Revoked event (purposeCode MESSAGING_<purpose>,
 * scopeCode = channel) are one transaction; the event is published only when the effective state changes (an absent row counts as the
 * purpose's default: transactional granted, marketing and others not).
 */
export async function writeMessagingConsent(
  prisma: Pick<PrismaService, "$transaction">,
  input: { tenantId: string; patientId: string; channel: MessageChannel; purpose: string; granted: boolean; source: string },
): Promise<{ id: string; granted: boolean }> {
  return prisma.$transaction(async (tx) => {
    const key = { patientId_channel_purpose: { patientId: input.patientId, channel: input.channel, purpose: input.purpose } };
    const before = await tx.messagingConsent.findUnique({ where: key, select: { granted: true, tenantId: true } });
    const wasGranted = before && before.tenantId === input.tenantId ? before.granted : defaultFor(input.purpose);
    const row = await tx.messagingConsent.upsert({
      where: key,
      create: { tenantId: input.tenantId, patientId: input.patientId, channel: input.channel, purpose: input.purpose, granted: input.granted, source: input.source },
      update: { granted: input.granted, source: input.source },
      select: { id: true, granted: true },
    });
    await publishConsentChange(tx, {
      tenantId: input.tenantId,
      patientId: input.patientId,
      consentId: row.id,
      purposeCode: messagingPurposeCode(input.purpose),
      scopeCode: input.channel,
      wasGranted,
      granted: input.granted,
    });
    return row;
  });
}

function defaultFor(purpose: string): boolean {
  return purpose === MESSAGING_CONSENT_TRANSACTIONAL || purpose === MESSAGING_CONSENT_MARKETING ? defaultConsentGranted(purpose) : false;
}
