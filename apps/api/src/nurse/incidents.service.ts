import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { PrismaService } from "../prisma/prisma.service";
import { assertAgencyManager, assertNurseEdition, trimText } from "./wc-nurse-scope";

export const INCIDENT_CATEGORIES = ["FALL", "MEDICATION_ERROR", "NEAR_MISS", "PRESSURE_INJURY", "EQUIPMENT", "VIOLENCE", "OTHER"] as const;
export const INCIDENT_HARM = ["NONE", "MINOR", "MODERATE", "SEVERE", "DEATH"] as const;
/** Harm maps onto the legacy severity column so existing incident views keep working. */
const SEVERITY: Record<(typeof INCIDENT_HARM)[number], string> = { NONE: "LOW", MINOR: "LOW", MODERATE: "MEDIUM", SEVERE: "HIGH", DEATH: "CRITICAL" };

type Action = { id: string; text: string; ownerUserId?: string | null; dueOn?: string | null; doneAt?: string | null; doneById?: string | null };

/**
 * N05 incident register (Nurse edition). No flag: a safety control (ADR-025). Anyone on the team reports (falls, medication errors, near misses...);
 * a manager who is NOT the reporter reviews (two-person rule), records corrective actions and closes it only when every action is done. Everything is audited.
 * Lifecycle: OPEN -> UNDER_REVIEW -> CLOSED. Legacy unsafe-abort incidents (no category) stay as they are.
 */
@Injectable()
export class IncidentsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async report(tenantId: string, user: JwtUser, b: { category: string; harm: string; occurredAt: string; summary: string; summaryAr?: string; patientId?: string; appointmentId?: string; immediateAction?: string; clinicId?: string; clientRef?: string }) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    if (!(INCIDENT_CATEGORIES as readonly string[]).includes(b.category)) throw new BadRequestException(`category must be one of ${INCIDENT_CATEGORIES.join(", ")}`);
    if (!(INCIDENT_HARM as readonly string[]).includes(b.harm)) throw new BadRequestException(`harm must be one of ${INCIDENT_HARM.join(", ")}`);
    const summary = trimText(b.summary, 2000);
    if (summary.length < 10) throw new BadRequestException("Describe what happened (at least 10 characters)");
    const occurredAt = new Date(b.occurredAt);
    if (Number.isNaN(occurredAt.getTime()) || occurredAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException("occurredAt must be a valid time, not in the future");
    if (b.clientRef) {
      const dup = await this.prisma.clinicalIncident.findUnique({ where: { clientRef: b.clientRef } });
      if (dup) {
        if (dup.tenantId !== tenantId) throw new ConflictException({ code: "CLIENT_REF_REUSED", message: "clientRef already used" });
        return this.view(dup);
      }
    }
    if (b.patientId) {
      const p = await this.prisma.patient.findFirst({ where: { id: b.patientId, tenantId }, select: { id: true } });
      if (!p) throw new NotFoundException("Patient not found");
    }
    let clinicId = b.clinicId ?? null;
    if (b.appointmentId) {
      const a = await this.prisma.appointment.findFirst({ where: { id: b.appointmentId, tenantId }, select: { clinicId: true, patientId: true } });
      if (!a) throw new NotFoundException("Visit not found");
      if (b.patientId && a.patientId !== b.patientId) throw new BadRequestException("The visit belongs to another patient");
      clinicId = a.clinicId;
    }
    if (!clinicId) clinicId = (await this.prisma.clinic.findFirst({ where: { tenantId }, select: { id: true }, orderBy: { createdAt: "asc" } }))?.id ?? null;
    if (!clinicId) throw new BadRequestException("No clinic or practice found for this organisation");
    const row = await this.prisma.clinicalIncident.create({
      data: {
        tenantId,
        clinicId,
        reportedByUserId: user.userId,
        severity: SEVERITY[b.harm as (typeof INCIDENT_HARM)[number]],
        summaryEn: summary,
        summaryAr: trimText(b.summaryAr, 2000),
        status: "OPEN",
        category: b.category,
        harm: b.harm,
        occurredAt,
        patientId: b.patientId ?? null,
        appointmentId: b.appointmentId ?? null,
        immediateAction: trimText(b.immediateAction, 1000) || null,
        clientRef: b.clientRef ?? null,
      },
    }).catch(async (e: unknown) => {
      if (b.clientRef && (e as { code?: string })?.code === "P2002") return this.prisma.clinicalIncident.findUniqueOrThrow({ where: { clientRef: b.clientRef } });
      throw e;
    });
    // never the free-text summary in audit metadata (it may name the patient)
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId, action: "incident.reported", resource: "ClinicalIncident", resourceId: row.id, metadata: { category: b.category, harm: b.harm } });
    return this.view(row);
  }

  async list(tenantId: string, q: { status?: string; category?: string; patientId?: string }) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    const rows = await this.prisma.clinicalIncident.findMany({
      where: { tenantId, category: q.category ? q.category : { not: null }, ...(q.status ? { status: q.status } : {}), ...(q.patientId ? { patientId: q.patientId } : {}) },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const counts = await this.prisma.clinicalIncident.groupBy({ by: ["status"], where: { tenantId, category: { not: null } }, _count: true });
    return { items: rows.map((r) => this.view(r)), counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
  }

  async get(tenantId: string, id: string) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    return this.view(await this.row(tenantId, id));
  }

  /** A manager who did not report it starts the review. */
  async startReview(tenantId: string, user: JwtUser, id: string) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    assertAgencyManager(user, "review incidents");
    const r = await this.row(tenantId, id);
    if (r.reportedByUserId === user.userId) throw new ForbiddenException({ code: "TWO_PERSON_RULE", message: "The person who reported an incident cannot review it" });
    const n = await this.prisma.clinicalIncident.updateMany({ where: { id, tenantId, status: "OPEN" }, data: { status: "UNDER_REVIEW", reviewedById: user.userId, reviewStartedAt: new Date() } });
    if (!n.count) throw new ConflictException({ code: "INCIDENT_NOT_OPEN", message: `This incident is ${r.status}` });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: r.clinicId, action: "incident.review_started", resource: "ClinicalIncident", resourceId: id });
    return this.get(tenantId, id);
  }

  /** The reviewer records findings and corrective actions (add, or mark done). */
  async updateReview(tenantId: string, user: JwtUser, id: string, b: { reviewNote?: string; addActions?: { text: string; ownerUserId?: string; dueOn?: string }[]; doneActionIds?: string[] }) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    assertAgencyManager(user, "review incidents");
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ClinicalIncident" WHERE id = ${id} FOR UPDATE`;
      const r = await tx.clinicalIncident.findFirst({ where: { id, tenantId } });
      if (!r) throw new NotFoundException("Incident not found");
      if (r.status !== "UNDER_REVIEW") throw new ConflictException({ code: "INCIDENT_NOT_UNDER_REVIEW", message: "Start the review first" });
      if (r.reviewedById !== user.userId) throw new ForbiddenException({ code: "NOT_THE_REVIEWER", message: "Only the reviewer can update the review" });
      const actions = [...((r.actionsJson as Action[] | null) ?? [])];
      for (const a of b.addActions ?? []) {
        const text = trimText(a.text, 500);
        if (text.length < 3) throw new BadRequestException("Each action needs a description");
        if (a.dueOn && Number.isNaN(Date.parse(a.dueOn))) throw new BadRequestException("dueOn must be a date");
        actions.push({ id: randomUUID(), text, ownerUserId: a.ownerUserId ?? null, dueOn: a.dueOn ?? null, doneAt: null, doneById: null });
      }
      for (const done of b.doneActionIds ?? []) {
        const a = actions.find((x) => x.id === done);
        if (!a) throw new NotFoundException("Action not found");
        if (!a.doneAt) Object.assign(a, { doneAt: new Date().toISOString(), doneById: user.userId });
      }
      const updated = await tx.clinicalIncident.update({ where: { id }, data: { actionsJson: actions as unknown as Prisma.InputJsonValue, ...(b.reviewNote !== undefined ? { reviewNote: trimText(b.reviewNote, 4000) || null } : {}) } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: r.clinicId, action: "incident.review_updated", resource: "ClinicalIncident", resourceId: id, metadata: { actionsAdded: (b.addActions ?? []).length, actionsDone: (b.doneActionIds ?? []).length } });
      return this.view(updated);
    });
  }

  /** Close: needs a review note and every corrective action done. */
  async close(tenantId: string, user: JwtUser, id: string) {
    await assertNurseEdition(this.prisma, tenantId, "The incident register");
    assertAgencyManager(user, "close incidents");
    const r = await this.row(tenantId, id);
    if (r.status !== "UNDER_REVIEW") throw new ConflictException({ code: "INCIDENT_NOT_UNDER_REVIEW", message: "Only an incident under review can be closed" });
    if (r.reviewedById !== user.userId) throw new ForbiddenException({ code: "NOT_THE_REVIEWER", message: "Only the reviewer can close it" });
    if (!r.reviewNote?.trim()) throw new BadRequestException({ code: "REVIEW_NOTE_REQUIRED", message: "Write the review findings before closing" });
    const open = ((r.actionsJson as Action[] | null) ?? []).filter((a) => !a.doneAt);
    if (open.length) throw new ConflictException({ code: "ACTIONS_OPEN", message: `${open.length} corrective action(s) are still open`, open: open.map((a) => a.id) });
    const n = await this.prisma.clinicalIncident.updateMany({ where: { id, tenantId, status: "UNDER_REVIEW" }, data: { status: "CLOSED", closedAt: new Date(), closedById: user.userId } });
    if (!n.count) throw new ConflictException({ code: "INCIDENT_NOT_UNDER_REVIEW", message: "Already closed" });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: r.clinicId, action: "incident.closed", resource: "ClinicalIncident", resourceId: id });
    return this.get(tenantId, id);
  }

  private async row(tenantId: string, id: string) {
    const r = await this.prisma.clinicalIncident.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException("Incident not found");
    return r;
  }

  private view(r: Prisma.ClinicalIncidentGetPayload<object>) {
    return {
      id: r.id,
      category: r.category,
      harm: r.harm,
      severity: r.severity,
      status: r.status,
      occurredAt: r.occurredAt?.toISOString() ?? null,
      summary: r.summaryEn,
      summaryAr: r.summaryAr,
      patientId: r.patientId,
      appointmentId: r.appointmentId,
      immediateAction: r.immediateAction,
      reportedById: r.reportedByUserId,
      reviewedById: r.reviewedById,
      reviewStartedAt: r.reviewStartedAt?.toISOString() ?? null,
      reviewNote: r.reviewNote,
      actions: (r.actionsJson as Action[] | null) ?? [],
      closedAt: r.closedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
