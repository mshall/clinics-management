import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRole } from "../common/effective-roles";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { PrismaService } from "../prisma/prisma.service";
import { canonicalJson } from "./vertical-v1.service";
import { isAgencyManager, trimText } from "./wc-nurse-scope";
import { type Product, wcProduct } from "./wc-shared-rows.service";
import { emitVerticalEvent, VERTICAL_EVENT } from "../common/vertical-events";

/**
 * FC-WC S03 digital forms for every clinic (contracts 1.62.0 `clinic.digital_forms`; Nurse `nurse.digital_forms`, physio `clinic.physio_digital_forms`).
 * Same rules as the Dental consent forms (until the shared KVF forms engine exists): a DRAFT can never be filled in; approval is a manager's, and consent
 * wording also needs the reference of the legal review (counsel); a change to an approved form is a new DRAFT version; the patient signs against the digest
 * of exactly the wording and questions they saw; a signed submission never changes; staff see which answers differ from the previous submission.
 * Filled in on a clinic tablet (staff open it for the patient) or at home through a one-use link (7 days, hashed token, no patient data on the page).
 */
export const FORM_FLAGS: Record<Product, string> = { CLINIC: "clinic.digital_forms", NURSE: "nurse.digital_forms", PHYSIO: "clinic.physio_digital_forms" };
export const FORM_KINDS = ["INTAKE", "MEDICAL_HISTORY", "QUESTIONNAIRE", "CONSENT"] as const;
export type FormField = { id: string; kind: "TEXT" | "YES_NO" | "CHOICE" | "DATE"; labelEn: string; labelAr: string; required?: boolean; options?: { value: string; labelEn: string; labelAr: string }[] };
type Answers = Record<string, string | boolean>;
const LINK_DAYS = 7;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export function formDigest(t: { familyRef: string; version: number; titleEn: string; titleAr: string; bodyEn: string; bodyAr: string; fieldsJson: unknown }) {
  return sha(canonicalJson({ f: t.familyRef, v: t.version, te: t.titleEn, ta: t.titleAr, be: t.bodyEn, ba: t.bodyAr, q: t.fieldsJson }));
}

/** Validates the questions a clinic writes (ids unique, labels in both languages, choices with options). */
export function validateFields(raw: unknown): FormField[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 60) throw new BadRequestException("1-60 questions");
  const seen = new Set<string>();
  return raw.map((f: Partial<FormField>) => {
    const id = trimText(f?.id, 40);
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(id) || seen.has(id)) throw new BadRequestException(`question id "${id}" must be unique, lower case letters, digits or _`);
    seen.add(id);
    if (!["TEXT", "YES_NO", "CHOICE", "DATE"].includes(f.kind as string)) throw new BadRequestException(`question ${id}: kind must be TEXT, YES_NO, CHOICE or DATE`);
    const labelEn = trimText(f.labelEn, 300), labelAr = trimText(f.labelAr, 300);
    if (!labelEn || !labelAr) throw new BadRequestException(`question ${id}: a label in English and Arabic`);
    const out: FormField = { id, kind: f.kind as FormField["kind"], labelEn, labelAr, required: Boolean(f.required) };
    if (f.kind === "CHOICE") {
      if (!Array.isArray(f.options) || f.options.length < 2 || f.options.length > 20) throw new BadRequestException(`question ${id}: 2-20 options`);
      out.options = f.options.map((o) => ({ value: trimText(o?.value, 40), labelEn: trimText(o?.labelEn, 120), labelAr: trimText(o?.labelAr, 120) }));
      if (out.options.some((o) => !o.value || !o.labelEn || !o.labelAr) || new Set(out.options.map((o) => o.value)).size !== out.options.length) throw new BadRequestException(`question ${id}: options need a unique value and labels in both languages`);
    }
    return out;
  });
}

/** Checks answers against the questions: required ones present, the right type, choices from the list; unknown answers refused. */
export function validateAnswers(fields: FormField[], raw: unknown): Answers {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BadRequestException({ code: "INVALID_ANSWERS", message: "answers must be an object" });
  const a = raw as Record<string, unknown>;
  const out: Answers = {};
  for (const k of Object.keys(a)) if (!fields.some((f) => f.id === k)) throw new BadRequestException({ code: "INVALID_ANSWERS", message: `unknown question ${k}` });
  for (const f of fields) {
    const v = a[f.id];
    if (v === undefined || v === null || v === "") {
      if (f.required) throw new BadRequestException({ code: "ANSWER_REQUIRED", message: `${f.id} is required` });
      continue;
    }
    if (f.kind === "YES_NO") { if (typeof v !== "boolean") throw new BadRequestException({ code: "INVALID_ANSWERS", message: `${f.id} is yes or no` }); out[f.id] = v; continue; }
    if (typeof v !== "string") throw new BadRequestException({ code: "INVALID_ANSWERS", message: `${f.id} must be text` });
    if (f.kind === "DATE" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException({ code: "INVALID_ANSWERS", message: `${f.id} must be a date` });
    if (f.kind === "CHOICE" && !f.options!.some((o) => o.value === v)) throw new BadRequestException({ code: "INVALID_ANSWERS", message: `${f.id}: not one of the options` });
    out[f.id] = v.trim().slice(0, 2000);
  }
  return out;
}

export const changedFields = (prev: Answers | null, next: Answers) => (prev ? [...new Set([...Object.keys(prev), ...Object.keys(next)])].filter((k) => prev[k] !== next[k]).sort() : []);

type Signature = { signedBy: "PATIENT" | "GUARDIAN"; signerName: string; method: "TYPED" | "DRAWN"; signature: string; locale: "en" | "ar" };

@Injectable()
export class WcFormsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly flags?: FeatureFlagsService, @Optional() private readonly outbox?: OutboxEventService) {}

  private async gate(tenantId: string) {
    const p = await wcProduct(this.prisma, tenantId);
    if (this.flags) await requireFeature(this.flags, tenantId, FORM_FLAGS[p]);
    return p;
  }
  private frontDesk(u: JwtUser) {
    if (isAgencyManager(u) || hasAnyRole(u, [UserRole.RECEPTIONIST, UserRole.PHYSICIAN, UserRole.NURSE, UserRole.CLINIC_ASSISTANT])) return;
    throw new ForbiddenException({ code: "FORMS_ROLE_REQUIRED", message: "Only clinic staff open forms for patients" });
  }
  private view(t: Prisma.ClinicFormTemplateGetPayload<object>) {
    return { id: t.id, familyRef: t.familyRef, version: t.version, kind: t.kind, titleEn: t.titleEn, titleAr: t.titleAr, bodyEn: t.bodyEn, bodyAr: t.bodyAr, fields: t.fieldsJson as FormField[], status: t.status, digest: t.digest, approvedAt: t.approvedAt, legalReviewRef: t.legalReviewRef };
  }

  // ---------------------------------------------------------------- templates (managers)
  /** A new form, or a new DRAFT version of an existing one (familyRef). An unapproved draft is edited in place. */
  async saveTemplate(tenantId: string, user: JwtUser, b: { familyRef?: string; kind: string; titleEn: string; titleAr: string; bodyEn?: string; bodyAr?: string; fields: unknown }) {
    await this.gate(tenantId);
    if (!isAgencyManager(user)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only a manager writes forms" });
    if (!(FORM_KINDS as readonly string[]).includes(b.kind)) throw new BadRequestException(`kind must be ${FORM_KINDS.join(", ")}`);
    const titleEn = trimText(b.titleEn, 160), titleAr = trimText(b.titleAr, 160);
    if (!titleEn || !titleAr) throw new BadRequestException("A title in English and Arabic");
    const bodyEn = trimText(b.bodyEn, 20000), bodyAr = trimText(b.bodyAr, 20000);
    if (b.kind === "CONSENT" && (!bodyEn || !bodyAr)) throw new BadRequestException({ code: "CONSENT_WORDING_REQUIRED", message: "Consent forms need the wording in English and Arabic" });
    const fields = validateFields(b.fields);
    return this.prisma.$transaction(async (tx) => {
      const familyRef = trimText(b.familyRef, 40) || `frm_${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`form:${tenantId}:${familyRef}`}))`;
      const latest = await tx.clinicFormTemplate.findFirst({ where: { tenantId, familyRef }, orderBy: { version: "desc" } });
      if (b.familyRef && !latest) throw new NotFoundException("Form not found");
      if (latest && latest.kind !== b.kind) throw new BadRequestException({ code: "KIND_FIXED", message: "A form keeps its kind across versions" });
      const version = latest ? (latest.status === "DRAFT" ? latest.version : latest.version + 1) : 1;
      const digest = formDigest({ familyRef, version, titleEn, titleAr, bodyEn, bodyAr, fieldsJson: fields });
      const data = { kind: b.kind, titleEn, titleAr, bodyEn, bodyAr, fieldsJson: fields as unknown as Prisma.InputJsonValue, digest };
      const row = latest?.status === "DRAFT"
        ? await tx.clinicFormTemplate.update({ where: { id: latest.id }, data })
        : await tx.clinicFormTemplate.create({ data: { tenantId, familyRef, version, status: "DRAFT", createdById: user.userId, ...data } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "forms.template_saved", resource: "ClinicFormTemplate", resourceId: row.id, metadata: { version, kind: b.kind } });
      return this.view(row);
    });
  }

  /** A manager approves a DRAFT; consent wording needs the legal review's reference. The previous approved version is retired. */
  async approveTemplate(tenantId: string, user: JwtUser, id: string, b: { legalReviewRef?: string }) {
    await this.gate(tenantId);
    if (!isAgencyManager(user)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only a manager approves forms" });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM "ClinicFormTemplate" WHERE id = ${id} FOR UPDATE`;
      const t = await tx.clinicFormTemplate.findFirst({ where: { id, tenantId } });
      if (!t) throw new NotFoundException("Form not found");
      if (t.status !== "DRAFT") throw new ConflictException({ code: "NOT_A_DRAFT", message: "Only a draft is approved" });
      const legalReviewRef = trimText(b?.legalReviewRef, 120) || null;
      if (t.kind === "CONSENT" && !legalReviewRef) throw new ConflictException({ code: "LEGAL_REVIEW_REQUIRED", message: "Consent wording needs the reference of the legal review before patients can sign it" });
      await tx.clinicFormTemplate.updateMany({ where: { tenantId, familyRef: t.familyRef, status: "APPROVED" }, data: { status: "RETIRED" } });
      const row = await tx.clinicFormTemplate.update({ where: { id }, data: { status: "APPROVED", approvedById: user.userId, approvedAt: new Date(), legalReviewRef } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "forms.template_approved", resource: "ClinicFormTemplate", resourceId: id, metadata: { version: t.version, kind: t.kind, legalReview: Boolean(legalReviewRef) } });
      return this.view(row);
    });
  }

  async templates(tenantId: string) {
    await this.gate(tenantId);
    const rows = await this.prisma.clinicFormTemplate.findMany({ where: { tenantId, status: { in: ["DRAFT", "APPROVED"] } }, orderBy: [{ familyRef: "asc" }, { version: "desc" }] });
    return { items: rows.map((r) => this.view(r)) };
  }

  // ---------------------------------------------------------------- submissions
  private async submit(tenantId: string, i: { patientId: string; templateId: string; digest: string; answers: unknown; sig: Signature; channel: "CLINIC_TABLET" | "HOME_LINK"; recordedById: string | null; idempotencyKey: string }, tx: Prisma.TransactionClient) {
    const prior = await tx.clinicFormSubmission.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey: i.idempotencyKey } } });
    if (prior) return { id: prior.id, changedFieldIds: prior.changedFieldIds as string[], replayed: true };
    const t = await tx.clinicFormTemplate.findFirst({ where: { id: i.templateId, tenantId } });
    if (!t) throw new NotFoundException("Form not found");
    if (t.status !== "APPROVED") throw new ConflictException({ code: "FORM_NOT_APPROVED", message: "This form has not been approved and cannot be filled in" });
    if (i.digest !== t.digest) throw new ConflictException({ code: "FORM_CHANGED", message: "The form changed: reload it and read it again" });
    const answers = validateAnswers(t.fieldsJson as FormField[], i.answers);
    const s = i.sig;
    if (!["PATIENT", "GUARDIAN"].includes(s?.signedBy) || !["TYPED", "DRAWN"].includes(s?.method) || !["en", "ar"].includes(s?.locale)) throw new BadRequestException({ code: "SIGNATURE_REQUIRED", message: "Who signs, how, and in which language" });
    const signerName = trimText(s.signerName, 120);
    const signature = typeof s.signature === "string" ? s.signature : "";
    if (!signerName || signature.length < 2 || signature.length > 200_000) throw new BadRequestException({ code: "SIGNATURE_REQUIRED", message: "The signer's name and signature" });
    const last = await tx.clinicFormSubmission.findFirst({ where: { tenantId, patientId: i.patientId, familyRef: t.familyRef }, orderBy: { submittedAt: "desc" } });
    const changed = changedFields((last?.answersJson as Answers) ?? null, answers);
    const row = await tx.clinicFormSubmission.create({ data: { tenantId, patientId: i.patientId, templateId: t.id, familyRef: t.familyRef, templateVersion: t.version, digest: t.digest, answersJson: answers as Prisma.InputJsonValue, changedFieldIds: changed, signedBy: s.signedBy, signerName, signatureMethod: s.method, signatureDigest: sha(signature), channel: i.channel, locale: s.locale, recordedById: i.recordedById, idempotencyKey: i.idempotencyKey } });
    await emitVerticalEvent({ prisma: this.prisma, flags: this.flags, outbox: this.outbox }, { tenantId, type: VERTICAL_EVENT.FORM_SUBMITTED, aggregateId: row.id, data: { submissionId: row.id, templateRef: t.familyRef, templateVersion: t.version, kind: t.kind, channel: i.channel === "HOME_LINK" ? "PATIENT_APP" : "KIOSK", patientRef: i.patientId, answersSha256: sha(canonicalJson(answers)), submittedAt: row.submittedAt.toISOString() } }, tx);
    await this.audit.recordEvent({ tenantId, actorId: i.recordedById, clinicId: null, action: "forms.submitted", resource: "ClinicFormSubmission", resourceId: row.id, metadata: { kind: t.kind, version: t.version, channel: i.channel, changed: changed.length } });
    return { id: row.id, changedFieldIds: changed, replayed: false };
  }

  /** On a clinic tablet: staff open the form for the patient, who reads, answers and signs. */
  async submitAtClinic(tenantId: string, user: JwtUser, b: { patientId: string; templateId: string; digest: string; answers: unknown; signature: Signature; idempotencyKey: string }) {
    await this.gate(tenantId);
    this.frontDesk(user);
    const key = trimText(b.idempotencyKey, 80);
    if (!key) throw new BadRequestException("idempotencyKey is required");
    if (!(await this.prisma.patient.findFirst({ where: { id: b.patientId, tenantId }, select: { id: true } }))) throw new NotFoundException("Patient not found");
    return this.withRace(tenantId, key, () => this.prisma.$transaction((tx) => this.submit(tenantId, { patientId: b.patientId, templateId: b.templateId, digest: b.digest, answers: b.answers, sig: b.signature, channel: "CLINIC_TABLET", recordedById: user.userId, idempotencyKey: key }, tx)));
  }

  private async withRace<T>(tenantId: string, key: string, run: () => Promise<T>): Promise<T | { id: string; changedFieldIds: string[]; replayed: true }> {
    try {
      return await run();
    } catch (e) {
      if ((e as { code?: string })?.code === "P2002") {
        const prior = await this.prisma.clinicFormSubmission.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey: key } } });
        if (prior) return { id: prior.id, changedFieldIds: prior.changedFieldIds as string[], replayed: true };
      }
      throw e;
    }
  }

  async patientSubmissions(tenantId: string, patientId: string) {
    await this.gate(tenantId);
    const rows = await this.prisma.clinicFormSubmission.findMany({ where: { tenantId, patientId }, orderBy: { submittedAt: "desc" }, take: 100 });
    const tpl = await this.prisma.clinicFormTemplate.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.templateId))] } }, select: { id: true, titleEn: true, titleAr: true, kind: true, fieldsJson: true } });
    return { items: rows.map((r) => { const t = tpl.find((x) => x.id === r.templateId); return { id: r.id, familyRef: r.familyRef, templateVersion: r.templateVersion, kind: t?.kind, titleEn: t?.titleEn, titleAr: t?.titleAr, fields: t?.fieldsJson, answers: r.answersJson, changedFieldIds: r.changedFieldIds, signedBy: r.signedBy, signerName: r.signerName, channel: r.channel, submittedAt: r.submittedAt }; }) };
  }

  // ---------------------------------------------------------------- home link
  async createLink(tenantId: string, user: JwtUser, b: { patientId: string; templateId: string }) {
    await this.gate(tenantId);
    this.frontDesk(user);
    if (!(await this.prisma.patient.findFirst({ where: { id: b.patientId, tenantId }, select: { id: true } }))) throw new NotFoundException("Patient not found");
    const t = await this.prisma.clinicFormTemplate.findFirst({ where: { id: b.templateId, tenantId }, select: { status: true } });
    if (!t) throw new NotFoundException("Form not found");
    if (t.status !== "APPROVED") throw new ConflictException({ code: "FORM_NOT_APPROVED", message: "Only an approved form is sent to a patient" });
    const raw = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
    const row = await this.prisma.clinicFormLink.create({ data: { tenantId, patientId: b.patientId, templateId: b.templateId, tokenHash: sha(raw), expiresAt, createdById: user.userId } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "forms.link_created", resource: "ClinicFormLink", resourceId: row.id, metadata: {} });
    return { linkId: row.id, path: `/form/${raw}`, expiresAt: expiresAt.toISOString() };
  }

  private async link(raw: string) {
    if (typeof raw !== "string" || raw.length < 20 || raw.length > 80) throw new NotFoundException("Link not found");
    const l = await this.prisma.clinicFormLink.findUnique({ where: { tokenHash: sha(raw) } });
    if (!l) throw new NotFoundException("Link not found");
    if (l.usedAt) throw new GoneException({ code: "LINK_USED", message: "This form was already filled in" });
    if (l.expiresAt < new Date()) throw new GoneException({ code: "LINK_EXPIRED", message: "This link has expired; ask the clinic for a new one" });
    return l;
  }

  /** The patient's page: the clinic's name and the form; no patient data. */
  async publicForm(raw: string) {
    const l = await this.link(raw);
    await this.gate(l.tenantId);
    const t = await this.prisma.clinicFormTemplate.findUniqueOrThrow({ where: { id: l.templateId } });
    if (t.status !== "APPROVED") throw new GoneException({ code: "FORM_WITHDRAWN", message: "This form is no longer in use; ask the clinic for a new link" });
    const org = await this.prisma.tenant.findUniqueOrThrow({ where: { id: l.tenantId }, select: { name: true, nameAr: true } });
    return { clinicName: org.name, clinicNameAr: org.nameAr, expiresAt: l.expiresAt, form: this.view(t) };
  }

  /** Submitted once: parallel submits from two phones give one submission. */
  async publicSubmit(raw: string, b: { digest: string; answers: unknown; signature: Signature }) {
    const l = await this.link(raw);
    await this.gate(l.tenantId);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.clinicFormLink.updateMany({ where: { id: l.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!claimed.count) throw new GoneException({ code: "LINK_USED", message: "This form was already filled in" });
      const r = await this.submit(l.tenantId, { patientId: l.patientId, templateId: l.templateId, digest: b?.digest, answers: b?.answers, sig: b?.signature, channel: "HOME_LINK", recordedById: null, idempotencyKey: `link:${l.id}` }, tx);
      return { submitted: true, replayed: r.replayed };
    });
  }
}
