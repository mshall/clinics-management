import { HOST_DEFAULTS } from "../config/host-config";

/**
 * E12 Clinical Records: pure mapping of Clinic records to HL7 FHIR R4 resources (read-only export). No database access here.
 *
 * Deliberate limits (E20 terminology is not in place, so nothing is coded that the Clinic does not already hold as a code):
 *  - Diagnoses keep their ICD-10 code (system http://hl7.org/fhir/sid/icd-10) and text. Allergies and medications are text plus a Kiorly-local code,
 *    never SNOMED CT or RxNorm.
 *  - National id, documents, free-text SOAP notes and vitals are NOT exported (data minimisation; a later version can add them behind consent).
 *  - Only FINALIZED or AMENDED encounters are exported; drafts are work in progress.
 * Not validated against the official HL7 validator in this repository; tests check the structural rules these resources must satisfy.
 */
export const FHIR_BASE = HOST_DEFAULTS.fhirNamespaceBase;
export const SYS = {
  mrn: `${FHIR_BASE}/identifier/mrn`,
  allergy: `${FHIR_BASE}/CodeSystem/allergy`,
  visitType: `${FHIR_BASE}/CodeSystem/visit-type`,
  icd10: "http://hl7.org/fhir/sid/icd-10",
} as const;

export type PatientRow = { id: string; mrn: string; firstNameEn: string; lastNameEn: string; firstNameAr: string | null; lastNameAr: string | null; dob: Date | null; gender: "M" | "F" | "OTHER" | "UNKNOWN"; phone: string; email: string | null };
export type AllergyRow = { id: string; code: string; otherComment: string | null; createdAt: Date };
export type DiagnosisRow = { id: string; encounterId: string; icd10Code: string; descriptionEn: string; isPrimary: boolean; createdAt: Date };
export type MedicationRow = { id: string; encounterId: string; drugName: string; dosage: string | null; route: string | null; frequency: string | null; duration: string | null; instructions: string | null; quantity: number | null; refills: number | null };
export type EncounterRow = { id: string; patientId: string; clinicianId: string; status: "DRAFT" | "FINALIZED" | "AMENDED"; visitType: string; chiefComplaint: string | null; createdAt: Date; finalizedAt: Date | null };

const GENDER: Record<PatientRow["gender"], string> = { M: "male", F: "female", OTHER: "other", UNKNOWN: "unknown" };
const iso = (d: Date) => d.toISOString();
const day = (d: Date) => d.toISOString().slice(0, 10);
const ref = (type: string, id: string) => ({ reference: `${type}/${id}` });
const humanize = (code: string) => code.toLowerCase().split("_").join(" ");

export function toPatient(p: PatientRow) {
  const names: Array<Record<string, unknown>> = [{ use: "official", family: p.lastNameEn, given: [p.firstNameEn] }];
  if (p.firstNameAr || p.lastNameAr) names.push({ use: "usual", family: p.lastNameAr ?? undefined, given: p.firstNameAr ? [p.firstNameAr] : undefined, extension: [{ url: "http://hl7.org/fhir/StructureDefinition/language", valueCode: "ar" }] });
  const telecom: Array<Record<string, unknown>> = [];
  if (p.phone) telecom.push({ system: "phone", value: p.phone });
  if (p.email) telecom.push({ system: "email", value: p.email });
  return {
    resourceType: "Patient" as const,
    id: p.id,
    identifier: [{ use: "usual", type: { text: "Medical record number" }, system: SYS.mrn, value: p.mrn }],
    name: names,
    gender: GENDER[p.gender],
    ...(p.dob ? { birthDate: day(p.dob) } : {}),
    ...(telecom.length ? { telecom } : {}),
  };
}

export function toAllergy(patientId: string, a: AllergyRow) {
  const text = a.code === "OTHER" && a.otherComment ? a.otherComment : humanize(a.code);
  return {
    resourceType: "AllergyIntolerance" as const,
    id: a.id,
    clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", code: "active" }] },
    code: { coding: [{ system: SYS.allergy, code: a.code }], text },
    patient: ref("Patient", patientId),
    recordedDate: iso(a.createdAt),
  };
}

export function toEncounter(e: EncounterRow) {
  return {
    resourceType: "Encounter" as const,
    id: e.id,
    status: "finished", // only FINALIZED and AMENDED are exported
    class: { system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: "AMB", display: "ambulatory" },
    type: [{ coding: [{ system: SYS.visitType, code: e.visitType }], text: e.visitType }],
    subject: ref("Patient", e.patientId),
    participant: [{ individual: { reference: `Practitioner/${e.clinicianId}` } }],
    period: { start: iso(e.createdAt), ...(e.finalizedAt ? { end: iso(e.finalizedAt) } : {}) },
    ...(e.chiefComplaint ? { reasonCode: [{ text: e.chiefComplaint }] } : {}),
  };
}

export function toCondition(patientId: string, d: DiagnosisRow) {
  return {
    resourceType: "Condition" as const,
    id: d.id,
    clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" }] },
    category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-category", code: "encounter-diagnosis" }] }],
    code: { coding: [{ system: SYS.icd10, code: d.icd10Code }], text: d.descriptionEn },
    subject: ref("Patient", patientId),
    encounter: ref("Encounter", d.encounterId),
    recordedDate: iso(d.createdAt),
  };
}

export function toMedicationRequest(patientId: string, m: MedicationRow) {
  const dosageText = [m.dosage, m.route, m.frequency, m.duration].filter(Boolean).join(", ");
  return {
    resourceType: "MedicationRequest" as const,
    id: m.id,
    status: "unknown", // the Clinic does not track dispense or stop state per line
    intent: "order",
    medicationCodeableConcept: { text: m.drugName },
    subject: ref("Patient", patientId),
    encounter: ref("Encounter", m.encounterId),
    ...(dosageText || m.instructions ? { dosageInstruction: [{ text: [dosageText, m.instructions].filter(Boolean).join(". ") }] } : {}),
    ...(m.quantity != null || m.refills != null ? { dispenseRequest: { ...(m.refills != null ? { numberOfRepeatsAllowed: m.refills } : {}), ...(m.quantity != null ? { quantity: { value: m.quantity } } : {}) } } : {}),
  };
}

export type FhirRecords = { patient: PatientRow; allergies: AllergyRow[]; encounters: EncounterRow[]; diagnoses: DiagnosisRow[]; medications: MedicationRow[] };

/** One patient as a FHIR `collection` Bundle. Only resources that point at this patient are included. */
export function toBundle(r: FhirRecords, now: Date = new Date()) {
  const encounters = r.encounters.filter((e) => e.patientId === r.patient.id && e.status !== "DRAFT");
  const ids = new Set(encounters.map((e) => e.id));
  const resources = [
    toPatient(r.patient),
    ...r.allergies.map((a) => toAllergy(r.patient.id, a)),
    ...encounters.map(toEncounter),
    ...r.diagnoses.filter((d) => ids.has(d.encounterId)).map((d) => toCondition(r.patient.id, d)),
    ...r.medications.filter((m) => ids.has(m.encounterId)).map((m) => toMedicationRequest(r.patient.id, m)),
  ];
  return {
    resourceType: "Bundle" as const,
    type: "collection" as const,
    timestamp: iso(now),
    total: resources.length,
    entry: resources.map((resource) => ({ fullUrl: `urn:uuid:${resource.resourceType}:${resource.id}`, resource })),
  };
}
