import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { signSurveyToken } from "@kiorex/contracts";
import { credentialExpiry, dataProtection, feedback, followupReminders } from "@kiorex/engines";
import { Prisma, UserRole } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { hasAnyRole } from "../common/effective-roles";
import { activePacksFor, FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import { isAgencyManager, trimText } from "./wc-nurse-scope";

/** CLINIC = a general clinic (FC-WC, contracts 1.62.0): it gets only the rows the founder opened to general clinics (S08 feedback, S12, S19). */
export type Product = "NURSE" | "PHYSIO" | "CLINIC";
export const F = {
  instalments: { NURSE: "nurse.instalments", PHYSIO: "clinic.physio_instalments" },
  /** staff-recorded feedback stays Nurse/Physio; a general clinic receives feedback only from the Kiorex survey page (founder: public feedback is collected once, by Kiorex) */
  feedbackStaff: { NURSE: "nurse.feedback", PHYSIO: "clinic.physio_feedback" },
  feedback: { NURSE: "nurse.feedback", PHYSIO: "clinic.physio_feedback", CLINIC: "clinic.feedback" },
  credentials: { NURSE: "nurse.credential_alerts", PHYSIO: "clinic.physio_credential_alerts", CLINIC: "clinic.credential_alerts" },
  dataRequests: { NURSE: "nurse.data_requests", PHYSIO: "clinic.physio_data_requests", CLINIC: "clinic.data_requests" },
  followups: { PHYSIO: "clinic.physio_followup_reminders" },
} as const;

/** Which product an organisation is for the shared rows: NURSE edition, a clinic that enabled pack_physio, or a general clinic. */
export async function wcProduct(prisma: Pick<PrismaService, "tenant" | "tenantEntitlementOverride">, tenantId: string): Promise<Product> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
  if (t?.edition === "NURSE") return "NURSE";
  if ((await activePacksFor(prisma as PrismaService, tenantId)).includes("pack_physio")) return "PHYSIO";
  return "CLINIC";
}

/** A low score opens a complaint ticket with these SLA dates. */
export function complaintTicket(now: Date) {
  return { ticketState: "OPEN", ticketAckDue: new Date(now.getTime() + TICKET_SLA.ackHours * 3_600_000), ticketResolveDue: new Date(now.getTime() + TICKET_SLA.resolveHours * 3_600_000), ticketHistory: [{ state: "OPEN", at: now.toISOString(), byRef: "system" }] };
}
type Instalment = { index: number; dueOn: string; amountMinor: number; paidMinor: number; paidAt?: string | null; method?: string | null };
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Split a total exactly into n instalments in minor units (the remainder goes on the last one). */
export function splitInstalments(totalMinor: number, n: number) {
  const base = Math.floor(totalMinor / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? totalMinor - base * (n - 1) : base));
}

/** S08 survey: one NPS question (required), a 1-5 rating and a comment; a score of 6 or less, or a rating of 2 or less, is low. */
export const VISIT_SURVEY: feedback.Survey = {
  surveyId: "visit",
  version: 1,
  orgRef: "*",
  questions: [
    { id: "nps", kind: "NPS", required: true, label: { en: "How likely are you to recommend us?", ar: "ما مدى احتمال أن توصي بنا؟" } },
    { id: "rating", kind: "RATING_5", required: false, label: { en: "How was today's visit?", ar: "كيف كانت زيارة اليوم؟" } },
    { id: "comment", kind: "TEXT", required: false, label: { en: "Anything we should know?", ar: "هل هناك ما يجب أن نعرفه؟" } },
  ],
  lowScore: { nps: 6, rating: 2 },
};
const TICKET_SLA = { ackHours: 24, resolveHours: 72 };

/**
 * Nurse and Physio side of shared rows S05 (instalments recorded, never charged), S07 (follow-up due list for physiotherapy, sending is the hub's job),
 * S08 (post-visit feedback with a complaint ticket on a low score), S12 (credential expiry alerts; the block on expired credentials is never flagged and
 * already applies), S19 (patient data requests on the engines workflow). Every row is behind its org-scoped flag and only for NURSE-edition or pack_physio
 * organisations: a general clinic gets 403 and sees no change.
 */
@Injectable()
export class WcSharedRowsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly flags?: FeatureFlagsService) {}

  private async product(tenantId: string): Promise<Product> {
    return wcProduct(this.prisma, tenantId);
  }
  private async gate(tenantId: string, keys: Partial<Record<Product, string>>) {
    const p = await this.product(tenantId);
    const key = keys[p];
    if (!key) throw new ForbiddenException({ code: "VERTICAL_SCOPE_REQUIRED", message: p === "CLINIC" ? "This is a Nurse edition or physiotherapy pack feature" : "Not available for this organisation" });
    if (this.flags) await requireFeature(this.flags, tenantId, key);
    return p;
  }
  private moneyStaff(u: JwtUser) {
    if (isAgencyManager(u) || hasAnyRole(u, [UserRole.FINANCE_OFFICER, UserRole.RECEPTIONIST])) return;
    throw new ForbiddenException({ code: "MONEY_ROLE_REQUIRED", message: "Only the front desk, finance or a manager record instalments" });
  }

  // ---------------------------------------------------------------- S05 instalments
  async instalmentsCreate(tenantId: string, user: JwtUser, b: { invoiceId: string; count: number; firstDueOn: string; intervalDays: number }) {
    await this.gate(tenantId, F.instalments);
    this.moneyStaff(user);
    if (!Number.isInteger(b.count) || b.count < 2 || b.count > 24) throw new BadRequestException("count must be 2-24");
    if (![7, 14, 30].includes(b.intervalDays)) throw new BadRequestException("intervalDays must be 7, 14 or 30");
    const first = DateTime.fromISO(b.firstDueOn ?? "");
    if (!first.isValid) throw new BadRequestException("firstDueOn must be YYYY-MM-DD");
    const inv = await this.prisma.invoice.findFirst({ where: { id: b.invoiceId, tenantId }, include: { lines: { select: { amountPaid: true } } } });
    if (!inv) throw new NotFoundException("Invoice not found");
    const totalMinor = Math.round(inv.lines.reduce((s, l) => s + Number(l.amountPaid), 0) * 100);
    if (totalMinor <= 0) throw new ConflictException({ code: "NOTHING_TO_SPLIT", message: "The invoice has no amount" });
    const schedule: Instalment[] = splitInstalments(totalMinor, b.count).map((amountMinor, index) => ({ index, dueOn: first.plus({ days: b.intervalDays * index }).toISODate()!, amountMinor, paidMinor: 0 }));
    const row = await this.prisma.instalmentPlan.create({ data: { tenantId, invoiceId: inv.id, patientId: inv.patientId, currency: inv.currency, totalMinor, scheduleJson: schedule as unknown as Prisma.InputJsonValue, createdById: user.userId } }).catch((e: unknown) => {
      if ((e as { code?: string })?.code === "P2002") throw new ConflictException({ code: "PLAN_EXISTS", message: "This invoice already has an instalment plan" });
      throw e;
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "instalments.planned", resource: "InstalmentPlan", resourceId: row.id, metadata: { count: b.count } });
    return this.planView(row);
  }

  /** Record a payment received against one instalment (no money moves here); exact under parallel calls (plan row locked). */
  async instalmentPay(tenantId: string, user: JwtUser, planId: string, b: { index: number; amountMinor: number; method: string }) {
    await this.gate(tenantId, F.instalments);
    this.moneyStaff(user);
    if (!["CASH", "CARD", "TRANSFER", "WALLET"].includes(b.method)) throw new BadRequestException("method must be CASH, CARD, TRANSFER or WALLET");
    if (!Number.isInteger(b.amountMinor) || b.amountMinor <= 0) throw new BadRequestException("amountMinor must be a positive whole number");
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "InstalmentPlan" WHERE id = ${planId} FOR UPDATE`;
      const p = await tx.instalmentPlan.findFirst({ where: { id: planId, tenantId } });
      if (!p) throw new NotFoundException("Plan not found");
      if (p.status !== "ACTIVE") throw new ConflictException({ code: "PLAN_NOT_ACTIVE", message: `This plan is ${p.status}` });
      const sched = p.scheduleJson as unknown as Instalment[];
      const it = sched.find((x) => x.index === b.index);
      if (!it) throw new NotFoundException("Instalment not found");
      if (it.paidMinor + b.amountMinor > it.amountMinor) throw new ConflictException({ code: "ABOVE_INSTALMENT", message: `At most ${it.amountMinor - it.paidMinor} can still be recorded on this instalment` });
      it.paidMinor += b.amountMinor;
      it.paidAt = new Date().toISOString();
      it.method = b.method;
      const done = sched.every((x) => x.paidMinor >= x.amountMinor);
      return tx.instalmentPlan.update({ where: { id: p.id }, data: { scheduleJson: sched as unknown as Prisma.InputJsonValue, status: done ? "COMPLETED" : "ACTIVE" } });
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "instalments.payment_recorded", resource: "InstalmentPlan", resourceId: planId, metadata: { index: b.index, amountMinor: b.amountMinor, method: b.method } });
    return this.planView(row);
  }

  async instalmentsDue(tenantId: string, on = new Date()) {
    await this.gate(tenantId, F.instalments);
    const plans = await this.prisma.instalmentPlan.findMany({ where: { tenantId, status: "ACTIVE" } });
    const today = day(on);
    const items = plans.flatMap((p) => (p.scheduleJson as unknown as Instalment[]).filter((x) => x.paidMinor < x.amountMinor && x.dueOn <= DateTime.fromISO(today).plus({ days: 7 }).toISODate()!).map((x) => ({ planId: p.id, invoiceId: p.invoiceId, patientId: p.patientId, index: x.index, dueOn: x.dueOn, outstandingMinor: x.amountMinor - x.paidMinor, currency: p.currency, overdue: x.dueOn < today })));
    return { items: items.sort((a, b) => a.dueOn.localeCompare(b.dueOn)) };
  }

  private planView(p: Prisma.InstalmentPlanGetPayload<object>) {
    const s = p.scheduleJson as unknown as Instalment[];
    return { id: p.id, invoiceId: p.invoiceId, currency: p.currency, totalMinor: p.totalMinor, paidMinor: s.reduce((a, x) => a + x.paidMinor, 0), status: p.status, schedule: s };
  }

  // ---------------------------------------------------------------- S07 follow-up due list (physiotherapy)
  /** Patients whose next session is due (engines NEXT_SESSION rule: 7 days after the last session with sessions left and nothing booked). Sending is the hub's job. */
  async followupsDue(tenantId: string, on = new Date()) {
    await this.gate(tenantId, F.followups);
    const tz = (await this.prisma.clinic.findFirst({ where: { tenantId }, select: { timezone: true } }))?.timezone ?? "Africa/Cairo";
    const rule: followupReminders.FollowupRule = { id: "physio-next-session", vertical: "PHYSIO", kind: "NEXT_SESSION", label: "Book your next physiotherapy session", afterDays: 7, leadDays: 0, graceDays: 7, lapseDays: 30, maxAttempts: 2, attemptSpacingDays: 3, purpose: "CARE_REMINDER", templateKey: "physio_next_session", channels: ["WHATSAPP"] };
    const plans = await this.prisma.physioTreatmentPlan.findMany({ where: { tenantId, status: "ACTIVE" } });
    const subjects: followupReminders.FollowupSubject[] = [];
    for (const p of plans) {
      const last = await this.prisma.physioProgressNote.findFirst({ where: { tenantId, planId: p.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      const next = await this.prisma.appointment.findFirst({ where: { tenantId, patientId: p.patientId, startsAt: { gt: on }, status: { not: "CANCELLED" } }, orderBy: { startsAt: "asc" }, select: { startsAt: true } });
      const iso = (d: Date) => DateTime.fromJSDate(d, { zone: tz }).toISODate()!;
      subjects.push({ subjectRef: p.id, orgRef: tenantId, anchors: { lastSessionOn: iso(last?.createdAt ?? p.createdAt), sessionsRemaining: Math.max(0, p.sessionCount - p.sessionsCompleted), ...(next ? { nextBookingOn: iso(next.startsAt) } : {}) }, channels: {} });
    }
    const today = DateTime.fromJSDate(on, { zone: tz }).toISODate()!;
    const due = followupReminders.dueList([rule], subjects, tenantId, today);
    return { items: due.map((d) => ({ planId: d.subjectRef, patientId: plans.find((p) => p.id === d.subjectRef)?.patientId ?? null, dueOn: d.dueOn, status: d.status })) };
  }

  // ---------------------------------------------------------------- S08 feedback
  async feedbackSubmit(tenantId: string, user: JwtUser, appointmentId: string, b: { nps: number; rating?: number; comment?: string }) {
    await this.gate(tenantId, F.feedbackStaff);
    const a = await this.prisma.appointment.findFirst({ where: { id: appointmentId, tenantId }, select: { patientId: true, clinicId: true } });
    if (!a) throw new NotFoundException("Visit not found");
    const r: feedback.SurveyResponse = { responseId: appointmentId, surveyId: "visit", surveyVersion: 1, orgRef: tenantId, visitRef: appointmentId, subjectRef: a.patientId, answers: { nps: b.nps, ...(b.rating !== undefined ? { rating: b.rating } : {}), ...(b.comment ? { comment: trimText(b.comment, 2000) } : {}) }, submittedAt: new Date().toISOString() };
    const errs = feedback.validateResponse({ ...VISIT_SURVEY, orgRef: tenantId }, r);
    if (errs.length) throw new BadRequestException({ code: "INVALID_FEEDBACK", message: errs.join("; ") });
    const low = feedback.isLowScore({ ...VISIT_SURVEY, orgRef: tenantId }, r);
    const now = new Date();
    const ticket = low ? complaintTicket(now) : {};
    const row = await this.prisma.visitFeedback.create({ data: { tenantId, appointmentId, patientId: a.patientId, nps: b.nps, rating: b.rating ?? null, comment: trimText(b.comment, 2000) || null, lowScore: low, ...ticket } }).catch((e: unknown) => {
      if ((e as { code?: string })?.code === "P2002") throw new ConflictException({ code: "FEEDBACK_EXISTS", message: "Feedback for this visit was already recorded" });
      throw e;
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: a.clinicId, action: low ? "feedback.low_score_ticket" : "feedback.recorded", resource: "VisitFeedback", resourceId: row.id, metadata: { nps: b.nps } });
    return { id: row.id, lowScore: low, ticketState: row.ticketState };
  }

  async feedbackSummary(tenantId: string, days = 90) {
    await this.gate(tenantId, F.feedback);
    const rows = await this.prisma.visitFeedback.findMany({ where: { tenantId, submittedAt: { gte: new Date(Date.now() - days * 86_400_000) } } });
    const now = new Date();
    return {
      windowDays: days,
      nps: feedback.nps(rows.filter((r) => r.nps != null).map((r) => r.nps!)),
      csatBps: feedback.csatBps(rows.filter((r) => r.rating != null).map((r) => r.rating!)),
      responses: { total: rows.length, fromKiorexSurvey: rows.filter((r) => r.source === "KIOREX_SURVEY").length, lowScore: rows.filter((r) => r.lowScore).length },
      openTickets: rows.filter((r) => r.ticketState && ["OPEN", "ACKNOWLEDGED"].includes(r.ticketState)).map((r) => ({ id: r.id, appointmentId: r.appointmentId, state: r.ticketState, nps: r.nps, comment: r.comment, source: r.source, ackOverdue: r.ticketState === "OPEN" && r.ticketAckDue! < now, resolveOverdue: r.ticketResolveDue! < now })),
    };
  }

  /** A manager moves a complaint ticket; resolving needs a note. */
  async ticketMove(tenantId: string, user: JwtUser, id: string, to: string, note?: string) {
    await this.gate(tenantId, F.feedback);
    if (!isAgencyManager(user)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only a manager handles complaints" });
    const allowed: Record<string, string[]> = { OPEN: ["ACKNOWLEDGED", "RESOLVED"], ACKNOWLEDGED: ["RESOLVED"], RESOLVED: ["CLOSED", "OPEN"], CLOSED: [] };
    const f = await this.prisma.visitFeedback.findFirst({ where: { id, tenantId } });
    if (!f?.ticketState) throw new NotFoundException("Ticket not found");
    if (!allowed[f.ticketState]!.includes(to)) throw new ConflictException({ code: "TICKET_MOVE_NOT_ALLOWED", message: `${f.ticketState} cannot move to ${to}` });
    if (to === "RESOLVED" && !trimText(note, 1000)) throw new BadRequestException({ code: "RESOLUTION_NOTE_REQUIRED", message: "Say what was done" });
    const n = await this.prisma.visitFeedback.updateMany({ where: { id, ticketState: f.ticketState }, data: { ticketState: to, ticketHistory: [...((f.ticketHistory as unknown[]) ?? []), { state: to, at: new Date().toISOString(), byRef: user.userId, ...(note ? { note: trimText(note, 1000) } : {}) }] as Prisma.InputJsonValue, ...(to === "OPEN" ? { ticketResolveDue: new Date(Date.now() + TICKET_SLA.resolveHours * 3_600_000) } : {}) } });
    if (!n.count) throw new ConflictException({ code: "TICKET_CHANGED", message: "The ticket changed meanwhile" });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "feedback.ticket_moved", resource: "VisitFeedback", resourceId: id, metadata: { to } });
    return { id, state: to };
  }

  /**
   * S08 (contracts 1.63.0): a signed link to the shared Kiorex survey page for one finished visit (surveyRef = the appointment). Nothing is sent here: the
   * link goes out through the Kiorex hub's REVIEW_INVITATION. Signed with the organisation's Kiorex webhook secret; no patient data in the token.
   */
  async surveyLink(tenantId: string, appointmentId: string, opts: { locale?: "ar" | "en"; days?: number; now?: Date } = {}) {
    const product = await this.gate(tenantId, F.feedback);
    const a = await this.prisma.appointment.findFirst({ where: { id: appointmentId, tenantId }, select: { id: true, status: true } });
    if (!a) throw new NotFoundException("Visit not found");
    if (a.status !== "COMPLETED") throw new ConflictException({ code: "VISIT_NOT_COMPLETED", message: "A survey is only for a finished visit" });
    const secret = process.env.KIOREX_OUTBOX_WEBHOOK_SECRET?.trim() ?? "";
    if (secret.length < 16) throw new ConflictException({ code: "SURVEY_SECRET_MISSING", message: "The Kiorex webhook secret is not configured" });
    const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
    const days = Math.min(Math.max(opts.days ?? 14, 1), 60);
    const expiresAt = new Date((opts.now ?? new Date()).getTime() + days * 86_400_000);
    const clientKey = process.env.KIOREX_MARKETPLACE_CLIENT_KEY?.trim() || process.env.KIOREX_EVIDENCE_CLIENT_KEY?.trim() || "kx_dev_client";
    const token = signSurveyToken(secret, { product, clientKey, orgRef: tenantId, orgName: t.name.slice(0, 60), surveyRef: a.id, expiresAt: expiresAt.toISOString(), ...(opts.locale ? { locale: opts.locale } : {}) });
    return { surveyRef: a.id, token, expiresAt: expiresAt.toISOString() };
  }

  /**
   * S08 (contracts 1.63.0 POST /vertical/v1/surveys/{surveyRef}/responses): Kiorex sends the patient's answer. The survey must be a finished visit of the
   * organisation; one answer per visit (the same responseId replays, another is 409 ALREADY_ANSWERED); a low score opens a complaint ticket.
   */
  /** The signed route's entry: X-Kiorly-Org-Ref names the organisation (any clinic, FC-WC); an unknown organisation is 404 ORG_NOT_FOUND. */
  async surveyResponseForOrg(orgRef: string | undefined, surveyRef: string, b: { responseId: string; nps: number; comment?: string; answeredAt: string }) {
    const tenantId = orgRef?.trim();
    if (!tenantId) throw new BadRequestException({ code: "ORG_REF_REQUIRED", message: "X-Kiorly-Org-Ref is required" });
    if (!(await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } }))) throw new NotFoundException({ code: "ORG_NOT_FOUND", message: "Unknown provider organisation" });
    return this.surveyResponse(tenantId, surveyRef, b);
  }

  async surveyResponse(tenantId: string, surveyRef: string, b: { responseId: string; nps: number; comment?: string; answeredAt: string }) {
    await this.gate(tenantId, F.feedback);
    if (typeof b?.responseId !== "string" || b.responseId.length < 8 || b.responseId.length > 64) throw new BadRequestException({ code: "INVALID_RESPONSE", message: "responseId is 8-64 characters" });
    if (!Number.isInteger(b.nps) || b.nps < 0 || b.nps > 10) throw new BadRequestException({ code: "INVALID_RESPONSE", message: "nps is a whole number 0-10" });
    const answeredAt = new Date(b.answeredAt);
    if (Number.isNaN(answeredAt.getTime())) throw new BadRequestException({ code: "INVALID_RESPONSE", message: "answeredAt must be a date-time" });
    if (b.comment != null && (typeof b.comment !== "string" || b.comment.length > 1000)) throw new BadRequestException({ code: "INVALID_RESPONSE", message: "comment is at most 1000 characters" });
    const replay = async () => {
      const prior = await this.prisma.visitFeedback.findFirst({ where: { tenantId, appointmentId: surveyRef } });
      if (!prior) return null;
      if (prior.responseId === b.responseId) return { surveyRef, recorded: true, replayed: true, lowScore: prior.lowScore };
      throw new ConflictException({ code: "ALREADY_ANSWERED", message: "Another response was recorded for this survey" });
    };
    const done = await replay();
    if (done) return done;
    const a = await this.prisma.appointment.findFirst({ where: { id: surveyRef, tenantId }, select: { patientId: true, clinicId: true, status: true } });
    if (!a || a.status !== "COMPLETED") throw new NotFoundException({ code: "SURVEY_NOT_FOUND", message: "Unknown survey" });
    const comment = trimText(b.comment, 1000) || null;
    const r: feedback.SurveyResponse = { responseId: b.responseId, surveyId: "visit", surveyVersion: 1, orgRef: tenantId, visitRef: surveyRef, subjectRef: a.patientId, answers: { nps: b.nps, ...(comment ? { comment } : {}) }, submittedAt: answeredAt.toISOString() };
    const low = feedback.isLowScore({ ...VISIT_SURVEY, orgRef: tenantId }, r);
    try {
      const row = await this.prisma.visitFeedback.create({ data: { tenantId, appointmentId: surveyRef, patientId: a.patientId, nps: b.nps, comment, lowScore: low, source: "KIOREX_SURVEY", responseId: b.responseId, answeredAt, ...(low ? complaintTicket(new Date()) : {}) } });
      await this.audit.recordEvent({ tenantId, actorId: null, clinicId: a.clinicId, action: low ? "feedback.low_score_ticket" : "feedback.recorded", resource: "VisitFeedback", resourceId: row.id, metadata: { nps: b.nps, source: "KIOREX_SURVEY" } });
      return { surveyRef, recorded: true, replayed: false, lowScore: low };
    } catch (e) {
      // a parallel delivery of the same answer (or another answer) won the unique appointment row
      if ((e as { code?: string })?.code === "P2002") {
        const again = await replay();
        if (again) return again;
      }
      throw e;
    }
  }

  // ---------------------------------------------------------------- S12 credential alerts
  /** Licence and re-verification expiry alerts for the organisation's clinicians (90/60/30/7 days, then expired). Managers only. */
  async credentialAlerts(tenantId: string, user: JwtUser, on = new Date()) {
    await this.gate(tenantId, F.credentials);
    if (!isAgencyManager(user)) throw new ForbiddenException({ code: "MANAGER_REQUIRED", message: "Only a manager sees credential alerts" });
    const rows = await this.prisma.clinicianVerification.findMany({ where: { tenantId, nextReverifyAt: { not: null } }, select: { id: true, userId: true, status: true, syndicateNumber: true, nextReverifyAt: true } });
    const creds: credentialExpiry.Credential[] = rows.map((r) => ({ credentialId: r.id, orgRef: tenantId, staffRef: r.userId, kind: "PROFESSIONAL_LICENCE", issuer: "SYNDICATE", number: r.syndicateNumber ?? "-", status: r.status === "VERIFIED" ? "VERIFIED" : "UNVERIFIED", expiresOn: day(r.nextReverifyAt!) }));
    const alerts = credentialExpiry.expiryAlerts(creds, tenantId, day(on));
    const names = await this.prisma.user.findMany({ where: { id: { in: alerts.map((a) => a.staffRef) } }, select: { id: true, displayName: true } });
    return { items: alerts.map((a) => ({ ...a, staffName: names.find((n) => n.id === a.staffRef)?.displayName ?? null })) };
  }

  // ---------------------------------------------------------------- S19 data requests
  private async dsrPolicy(tenantId: string): Promise<dataProtection.DsrPolicy & { source: string }> {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { market: { select: { code: true, clinicalConfig: true } } } });
    const cfg = (t?.market?.clinicalConfig as { dsrPolicy?: { responseDays?: number; extensionDays?: number } } | null)?.dsrPolicy;
    if (cfg?.responseDays && cfg.extensionDays) return { market: t?.market?.code ?? "EG", responseDays: cfg.responseDays, extensionDays: cfg.extensionDays, source: "MARKET_PACK" };
    // NEEDS_HUMAN: counsel confirms the market's statutory periods; until then a conservative default is used and labelled as such
    return { market: t?.market?.code ?? "EG", responseDays: 30, extensionDays: 30, source: "DEFAULT_PENDING_COUNSEL" };
  }

  async dataRequestReceive(tenantId: string, user: JwtUser, b: { patientId: string; kind: string }) {
    await this.gate(tenantId, F.dataRequests);
    if (!["ACCESS", "PORTABILITY", "CORRECTION", "ERASURE", "OBJECTION"].includes(b.kind)) throw new BadRequestException("kind must be ACCESS, PORTABILITY, CORRECTION, ERASURE or OBJECTION");
    const p = await this.prisma.patient.findFirst({ where: { id: b.patientId, tenantId }, select: { id: true } });
    if (!p) throw new NotFoundException("Patient not found");
    const policy = await this.dsrPolicy(tenantId);
    const id = `dsr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const d = dataProtection.receiveRequest({ requestId: id, orgRef: tenantId, subjectRef: b.patientId, kind: b.kind as dataProtection.DsrKind, receivedAt: new Date().toISOString(), byRef: user.userId }, policy);
    const row = await this.prisma.patientDataRequest.create({ data: { id, tenantId, patientId: b.patientId, kind: d.kind, state: d.state, dueOn: d.dueOn, extended: d.extended, requestJson: d as unknown as Prisma.InputJsonValue, createdById: user.userId } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "data_request.received", resource: "PatientDataRequest", resourceId: row.id, metadata: { kind: d.kind } });
    return { ...d, policySource: policy.source };
  }

  /** Moves a request through the engines rules (nothing released before identity is verified; withheld records need reasons); one extension with a reason. */
  async dataRequestMove(tenantId: string, user: JwtUser, id: string, b: { to?: string; identityMethod?: string; note?: string; outcome?: dataProtection.DataRequest["outcome"]; extendReason?: string }) {
    await this.gate(tenantId, F.dataRequests);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PatientDataRequest" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.patientDataRequest.findFirst({ where: { id, tenantId } });
      if (!row) throw new NotFoundException("Request not found");
      let d = row.requestJson as unknown as dataProtection.DataRequest;
      const at = new Date().toISOString();
      try {
        if (b.extendReason) d = dataProtection.extend(d, await this.dsrPolicy(tenantId), at, user.userId, trimText(b.extendReason, 500));
        else if (b.to) d = dataProtection.moveRequest(d, b.to as dataProtection.DsrState, at, user.userId, { identityMethod: b.identityMethod, note: trimText(b.note, 1000) || undefined, outcome: b.outcome });
        else throw new BadRequestException("Give `to` or `extendReason`");
      } catch (e) {
        if (e instanceof BadRequestException) throw e;
        throw new ConflictException({ code: "DATA_REQUEST_MOVE_REFUSED", message: (e as Error).message });
      }
      await tx.patientDataRequest.update({ where: { id }, data: { state: d.state, dueOn: d.dueOn, extended: d.extended, requestJson: d as unknown as Prisma.InputJsonValue } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "data_request.moved", resource: "PatientDataRequest", resourceId: id, metadata: { state: d.state, extended: d.extended } });
      return d;
    });
  }

  async dataRequests(tenantId: string, on = new Date()) {
    await this.gate(tenantId, F.dataRequests);
    const rows = await this.prisma.patientDataRequest.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 200 });
    return { items: rows.map((r) => ({ ...(r.requestJson as unknown as dataProtection.DataRequest), overdue: dataProtection.isOverdue(r.requestJson as unknown as dataProtection.DataRequest, day(on)) })) };
  }
}
