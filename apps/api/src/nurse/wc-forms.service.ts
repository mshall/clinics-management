import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as kvf from "@kiorly/vertical-framework";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRole } from "../common/effective-roles";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { OutboxEventService } from "../messaging/outbox-event.service";
import { PrismaService } from "../prisma/prisma.service";
import { isAgencyManager, trimText } from "./wc-nurse-scope";
import { type Product, wcProduct } from "./wc-shared-rows.service";
import { emitVerticalEvent, VERTICAL_EVENT } from "../common/vertical-events";

/**
 * FC-WC S03 digital forms for every clinic (contracts 1.62.0 `clinic.digital_forms`; Nurse `nurse.digital_forms`, physio `clinic.physio_digital_forms`),
 * entirely on the shared KVF forms core (@kiorly/vertical-framework 1.10.0, contracts 1.69.0; the same rules as Radiology, Pharmacy and Dental): template
 * checks, the wording body, publishing, per-form legal review (consent always; other forms are signed without it), versions, answer checks, the signature
 * digest bound to KVF's template digest (title, questions and wording), changed answers and the FormSubmitted payload. Clinic keeps only its storage and API.
 * Filled in on a clinic tablet (KVF channel KIOSK) or at home through a one-use link (PATIENT_APP; 7 days, hashed token, no patient data on the page).
 */
export const FORM_FLAGS: Record<Product, string> = { CLINIC: "clinic.digital_forms", NURSE: "nurse.digital_forms", PHYSIO: "clinic.physio_digital_forms" };
export const FORM_KINDS = kvf.FORM_KINDS;
/** The Clinic API's question shape (unchanged for the web and stored as is). */
export type FormField = { id: string; kind: "TEXT" | "YES_NO" | "CHOICE" | "DATE"; labelEn: string; labelAr: string; required?: boolean; options?: { value: string; labelEn: string; labelAr: string }[] };
type Answers = kvf.Answers;
const LINK_DAYS = 7;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const KIND_TO_KVF = { TEXT: "LONG_TEXT", YES_NO: "YES_NO", CHOICE: "SINGLE_CHOICE", DATE: "DATE" } as const;
const STATUS_TO_KVF = { DRAFT: "DRAFT", APPROVED: "PUBLISHED", RETIRED: "RETIRED" } as const;

/** KVF errors keep the Clinic's codes: answer problems are INVALID_ANSWERS / ANSWER_REQUIRED, shape problems 400, state problems 409. */
function fromKvf(e: unknown, invalidCode = "INVALID_INPUT"): never {
  if (e instanceof kvf.DomainError) {
    if (e.code === "INVALID_INPUT") throw new BadRequestException({ code: invalidCode, message: e.message });
    if (e.code === "ANSWER_REQUIRED") throw new BadRequestException({ code: "ANSWER_REQUIRED", message: e.message });
    if (e.code === "SIGNATURE_REQUIRED" || e.code === "GUARDIAN_REQUIRED") throw new BadRequestException({ code: e.code, message: e.message });
    if (e.code === "TEMPLATE_NOT_PUBLISHED") throw new ConflictException({ code: "FORM_NOT_APPROVED", message: "This form has not been approved and cannot be filled in" });
    throw new ConflictException({ code: e.code, message: e.message });
  }
  throw e;
}

/** A stored Clinic template as the KVF template (the shared rules run on this). */
export function toKvf(t: { familyRef: string; version: number; kind: string; titleEn: string; titleAr: string; bodyEn?: string; bodyAr?: string; fieldsJson: unknown; status: string; tenantId: string; legalReviewRef?: string | null }, product: Product): kvf.FormTemplate {
  const fields = (t.fieldsJson as FormField[]).map((f) => ({ id: f.id, kind: KIND_TO_KVF[f.kind], label: { en: f.labelEn, ar: f.labelAr }, ...(f.required ? { required: true } : {}), ...(f.kind === "CHOICE" ? { options: (f.options ?? []).map((o) => ({ value: o.value, en: o.labelEn, ar: o.labelAr })) } : {}) })) as kvf.FormField[];
  return { templateRef: t.familyRef, version: t.version, product, orgRef: t.tenantId, kind: t.kind as kvf.FormKind, title: { en: t.titleEn, ar: t.titleAr }, fields, ...(t.bodyEn && t.bodyAr ? { body: { en: t.bodyEn, ar: t.bodyAr } } : {}), requiresSignature: true, ...(t.kind === "CONSENT" ? {} : { requiresLegalReview: false }), status: STATUS_TO_KVF[t.status as keyof typeof STATUS_TO_KVF] ?? "DRAFT", authoredBy: "PROVIDER", ...(t.legalReviewRef ? { legalReviewRef: t.legalReviewRef } : {}) };
}

/** What the patient signs against: KVF's template digest (ref, version, title, questions and the wording body). */
export const formDigest = (t: kvf.FormTemplate) => kvf.templateDigest(t);

/** The Clinic API's questions, trimmed into the stored shape; the rules are KVF's (checkTemplate). */
function cleanFields(raw: unknown): FormField[] {
  if (!Array.isArray(raw)) throw new BadRequestException("fields must be a list");
  return raw.map((f: Partial<FormField>) => {
    if (!["TEXT", "YES_NO", "CHOICE", "DATE"].includes(f?.kind as string)) throw new BadRequestException(`question ${String(f?.id)}: kind must be TEXT, YES_NO, CHOICE or DATE`);
    return { id: trimText(f.id, 40), kind: f.kind as FormField["kind"], labelEn: trimText(f.labelEn, 500), labelAr: trimText(f.labelAr, 500), required: Boolean(f.required), ...(f.kind === "CHOICE" ? { options: (Array.isArray(f.options) ? f.options : []).map((o) => ({ value: trimText(o?.value, 40), labelEn: trimText(o?.labelEn, 120), labelAr: trimText(o?.labelAr, 120) })) } : {}) };
  });
}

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
    if (Boolean(bodyEn) !== Boolean(bodyAr)) throw new BadRequestException({ code: "WORDING_BOTH_LANGUAGES", message: "The wording is given in English and Arabic, or not at all" });
    const fields = cleanFields(b.fields);
    const product = await wcProduct(this.prisma, tenantId);
    return this.prisma.$transaction(async (tx) => {
      const familyRef = trimText(b.familyRef, 40) || `frm_${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`form:${tenantId}:${familyRef}`}))`;
      const latest = await tx.clinicFormTemplate.findFirst({ where: { tenantId, familyRef }, orderBy: { version: "desc" } });
      if (b.familyRef && !latest) throw new NotFoundException("Form not found");
      if (latest && latest.kind !== b.kind) throw new BadRequestException({ code: "KIND_FIXED", message: "A form keeps its kind across versions" });
      // KVF: a change to a published form is the next DRAFT version (the published one stays as it was); an unpublished draft is edited in place
      const base = { familyRef, version: 1, kind: b.kind, titleEn, titleAr, bodyEn, bodyAr, fieldsJson: fields, status: "DRAFT", tenantId };
      let candidate = toKvf(latest?.status === "DRAFT" ? { ...base, version: latest.version } : base, product);
      if (latest && latest.status !== "DRAFT") candidate = kvf.nextVersion(toKvf(latest, product), { title: candidate.title, fields: candidate.fields, requiresSignature: candidate.requiresSignature, body: candidate.body, requiresLegalReview: candidate.requiresLegalReview });
      try {
        kvf.checkTemplate(candidate);
      } catch (e) {
        fromKvf(e);
      }
      const version = candidate.version;
      const digest = formDigest(candidate);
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
      const legalReviewRef = trimText(b?.legalReviewRef, 120) || undefined;
      const product = await wcProduct(this.prisma, tenantId);
      try {
        kvf.publishTemplate(toKvf(t, product), { by: user.userId, at: new Date().toISOString(), legalReviewRef }); // KVF: a signed (consent) form needs the legal review reference
      } catch (e) {
        fromKvf(e);
      }
      for (const prev of await tx.clinicFormTemplate.findMany({ where: { tenantId, familyRef: t.familyRef, status: "APPROVED" } })) {
        kvf.retireTemplate(toKvf(prev, product));
        await tx.clinicFormTemplate.update({ where: { id: prev.id }, data: { status: "RETIRED" } });
      }
      const row = await tx.clinicFormTemplate.update({ where: { id }, data: { status: "APPROVED", approvedById: user.userId, approvedAt: new Date(), legalReviewRef: legalReviewRef ?? null } });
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
    const product = await wcProduct(this.prisma, tenantId);
    const tpl = toKvf(t, product);
    if (tpl.status !== "PUBLISHED") fromKvf(new kvf.DomainError("TEMPLATE_NOT_PUBLISHED", "not published"));
    if (i.digest !== t.digest) throw new ConflictException({ code: "FORM_CHANGED", message: "The form changed: reload it and read it again" });
    const s = i.sig;
    if (!["PATIENT", "GUARDIAN"].includes(s?.signedBy) || !["TYPED", "DRAWN"].includes(s?.method) || !["en", "ar"].includes(s?.locale)) throw new BadRequestException({ code: "SIGNATURE_REQUIRED", message: "Who signs, how, and in which language" });
    const signerName = trimText(s.signerName, 120);
    const signature = typeof s.signature === "string" ? s.signature : "";
    if (!signerName || signature.length < 2 || signature.length > 200_000) throw new BadRequestException({ code: "SIGNATURE_REQUIRED", message: "The signer's name and signature" });
    const last = await tx.clinicFormSubmission.findFirst({ where: { tenantId, patientId: i.patientId, familyRef: t.familyRef }, orderBy: { submittedAt: "desc" } });
    const patient = await tx.patient.findFirst({ where: { id: i.patientId, tenantId }, select: { dob: true, approxAgeYears: true } });
    const minor = patient?.dob ? Date.now() - patient.dob.getTime() < 18 * 365.25 * 86_400_000 : (patient?.approxAgeYears ?? 99) < 18;
    const at = new Date().toISOString();
    const raw = i.answers && typeof i.answers === "object" && !Array.isArray(i.answers) ? Object.fromEntries(Object.entries(i.answers as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v])) : i.answers;
    let sub: kvf.FormSubmission;
    try {
      sub = kvf.submitForm(tpl, {
        submissionId: randomUUID(), patientRef: i.patientId, channel: i.channel === "HOME_LINK" ? "PATIENT_APP" : "KIOSK", answers: raw as Answers, at, patientIsMinor: minor,
        signature: { by: s.signedBy, signerName, ...(s.signedBy === "GUARDIAN" ? { guardianRef: `typed:${sha(signerName).slice(0, 16)}` } : {}), data: signature },
      });
    } catch (e) {
      fromKvf(e, "INVALID_ANSWERS");
    }
    const answers = sub.answers;
    const changed = last ? kvf.diffAnswers(last.answersJson as Answers, answers).map((d) => d.field) : [];
    const row = await tx.clinicFormSubmission.create({ data: { id: sub.submissionId, tenantId, patientId: i.patientId, templateId: t.id, familyRef: t.familyRef, templateVersion: t.version, digest: t.digest, answersJson: answers as Prisma.InputJsonValue, changedFieldIds: changed, signedBy: s.signedBy, signerName, signatureMethod: s.method, signatureDigest: sub.signature!.sha256, channel: i.channel, locale: s.locale, recordedById: i.recordedById, idempotencyKey: i.idempotencyKey, submittedAt: new Date(at) } });
    await emitVerticalEvent({ prisma: this.prisma, flags: this.flags, outbox: this.outbox }, { tenantId, type: VERTICAL_EVENT.FORM_SUBMITTED, aggregateId: row.id, data: kvf.formSubmittedData(tpl, sub) }, tx);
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
