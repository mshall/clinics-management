/**
 * E09 document-intelligence for Clinic ON-04 / clinician verification uploads.
 * Fixture only — never auto-approves a credential.
 */
import { providerOnboarding } from "@kiorex/engines";

export function analyseClinicDocument(i: {
  documentRef: string;
  mimeType: string;
  byteLength: number;
  label?: string;
}) {
  const r = providerOnboarding.analyseDocumentFixture({
    documentRef: i.documentRef.slice(0, 120),
    mimeType: i.mimeType.slice(0, 80),
    byteLength: i.byteLength,
    label: i.label?.slice(0, 200),
  });
  return {
    ...r,
    advisory: true as const,
    decisionRequired: true as const,
    engine: "providerOnboarding.analyseDocumentFixture" as const,
    analysedAt: new Date().toISOString(),
    nextActions: providerOnboarding.documentNextActions(r),
  };
}
