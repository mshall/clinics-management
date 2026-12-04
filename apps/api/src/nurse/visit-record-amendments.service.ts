import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { PrismaService } from "../prisma/prisma.service";
import { evaluateVitals, resolveVitalsThresholds, validateVitalsInput, type VitalsInput } from "./vitals";
import { assertNurseEdition, isAgencyManager, trimText } from "./wc-nurse-scope";

export const AMENDABLE_FIELDS = ["assessment", "intervention", "evaluation", "freeText", "medicationFreeText", "checklist"] as const;
export const AMENDABLE_VITALS = ["systolic", "diastolic", "pulse", "temperatureC", "spo2", "respiratoryRate", "glucoseMgDl", "painScore"] as const;
type Field = (typeof AMENDABLE_FIELDS)[number];
type VitalField = (typeof AMENDABLE_VITALS)[number];

export type AmendmentChange =
  | { field: Field; before: unknown; after: unknown }
  | { vitalsId: string; field: VitalField; before: number | null; after: number | null };

/**
 * N06 — versioned amendments (addenda) to a SIGNED nursing visit record (record integrity, no flag; Nurse edition). The signed record and its vitals rows are
 * never changed: each amendment stores {before, after} per field with a mandatory reason, author and time, numbered 1, 2, 3 under a row lock. The current view
 * applies them in order; the original is returned alongside. A corrected vital sign is re-checked against the thresholds: if the corrected set is critical the
 * answer says so and it is audited like a critical reading (escalation is logged on the original observation, which the existing endpoint allows).
 * Who: the nurse who signed it, or a manager.
 */
@Injectable()
export class VisitRecordAmendmentsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async amend(tenantId: string, user: JwtUser, appointmentId: string, b: { reason: string; changes?: { field: string; after: unknown }[]; vitals?: { vitalsId: string; field: string; after: number | null }[] }) {
    await assertNurseEdition(this.prisma, tenantId, "Visit record amendments");
    const reason = trimText(b.reason, 1000);
    if (reason.length < 5) throw new BadRequestException({ code: "AMENDMENT_REASON_REQUIRED", message: "Give the reason for the amendment (at least 5 characters)" });
    if (!(b.changes?.length || b.vitals?.length)) throw new BadRequestException("Nothing to amend");
    return this.prisma.$transaction(async (tx) => {
      const rec0 = await tx.visitRecord.findFirst({ where: { appointmentId, tenantId }, select: { id: true } });
      if (!rec0) throw new NotFoundException("Visit record not found");
      await tx.$queryRaw`SELECT id FROM "VisitRecord" WHERE id = ${rec0.id} FOR UPDATE`;
      const rec = await tx.visitRecord.findUniqueOrThrow({ where: { id: rec0.id }, include: { vitals: true } });
      if (rec.status !== "SIGNED") throw new ConflictException({ code: "VISIT_RECORD_NOT_SIGNED", message: "A draft record is edited directly; amendments are for signed records" });
      if (rec.nurseId !== user.userId && !isAgencyManager(user)) throw new ForbiddenException({ code: "NOT_THE_AUTHOR", message: "Only the nurse who signed the record or a manager can amend it" });
      const prior = await tx.visitRecordAmendment.findMany({ where: { visitRecordId: rec.id }, orderBy: { version: "asc" } });
      const current = applyAmendments(rec, prior.map((p) => p.changesJson as unknown as AmendmentChange[]));
      const changes: AmendmentChange[] = [];
      for (const c of b.changes ?? []) {
        if (!(AMENDABLE_FIELDS as readonly string[]).includes(c.field)) throw new BadRequestException(`field must be one of ${AMENDABLE_FIELDS.join(", ")}`);
        const f = c.field as Field;
        let after: unknown;
        if (f === "checklist") {
          if (!Array.isArray(c.after) || c.after.some((x) => typeof x?.task !== "string" || typeof x?.done !== "boolean")) throw new BadRequestException("checklist must be [{ task, done, note? }]");
          after = (c.after as { task: string; done: boolean; note?: string }[]).map((x) => ({ task: x.task.slice(0, 300), done: x.done, ...(x.note ? { note: String(x.note).slice(0, 500) } : {}) }));
        } else {
          if (c.after !== null && typeof c.after !== "string") throw new BadRequestException(`${f} must be text`);
          after = c.after === null ? null : (c.after as string).slice(0, 5000);
        }
        if (JSON.stringify(current.fields[f]) === JSON.stringify(after)) throw new BadRequestException(`${f} is unchanged`);
        changes.push({ field: f, before: current.fields[f], after });
      }
      const correctedVitals = new Map<string, VitalsInput>();
      for (const v of b.vitals ?? []) {
        if (!(AMENDABLE_VITALS as readonly string[]).includes(v.field)) throw new BadRequestException(`vital must be one of ${AMENDABLE_VITALS.join(", ")}`);
        const obs = current.vitals.get(v.vitalsId);
        if (!obs) throw new NotFoundException("Vitals observation not found on this record");
        const f = v.field as VitalField;
        if (v.after !== null && (typeof v.after !== "number" || !Number.isFinite(v.after))) throw new BadRequestException(`${f} must be a number`);
        const before = obs[f] ?? null;
        if (before === v.after) throw new BadRequestException(`${f} is unchanged`);
        const next = { ...(correctedVitals.get(v.vitalsId) ?? obs), [f]: v.after ?? undefined } as VitalsInput;
        const err = validateVitalsInput(next);
        if (err) throw new BadRequestException(err);
        correctedVitals.set(v.vitalsId, next);
        changes.push({ vitalsId: v.vitalsId, field: f, before, after: v.after });
      }
      let critical: { vitalsId: string; flags: Record<string, string> }[] = [];
      if (correctedVitals.size) {
        const patient = await tx.patient.findFirst({ where: { id: rec.patientId, tenantId }, select: { tenant: { select: { market: { select: { clinicalConfig: true } } } } } });
        const thresholds = resolveVitalsThresholds(patient?.tenant.market ?? null);
        critical = [...correctedVitals.entries()].map(([id, input]) => ({ id, ev: evaluateVitals(input, thresholds) })).filter((x) => x.ev.critical).map((x) => ({ vitalsId: x.id, flags: x.ev.flags as Record<string, string> }));
      }
      const version = (prior.at(-1)?.version ?? 0) + 1;
      const row = await tx.visitRecordAmendment.create({ data: { tenantId, visitRecordId: rec.id, version, changesJson: changes as unknown as Prisma.InputJsonValue, reason, authorId: user.userId } });
      await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "visit_record.amended", resource: "VisitRecord", resourceId: rec.id, metadata: { version, fields: changes.map((c) => c.field), vitals: changes.filter((c) => "vitalsId" in c).length } });
      for (const c of critical) await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "vitals.critical_recorded", resource: "VitalsObservation", resourceId: c.vitalsId, metadata: { flagged: Object.keys(c.flags), via: "amendment", version } });
      return { amendmentId: row.id, version, criticalAfterCorrection: critical, escalationRequired: critical.length > 0 };
    });
  }

  /** Original as signed, every amendment (version, author, time, reason, before/after) and the current values. */
  async history(tenantId: string, appointmentId: string) {
    await assertNurseEdition(this.prisma, tenantId, "Visit record amendments");
    const rec = await this.prisma.visitRecord.findFirst({ where: { appointmentId, tenantId }, include: { vitals: true } });
    if (!rec) throw new NotFoundException("Visit record not found");
    const list = await this.prisma.visitRecordAmendment.findMany({ where: { visitRecordId: rec.id }, orderBy: { version: "asc" } });
    const original = applyAmendments(rec, []);
    const current = applyAmendments(rec, list.map((a) => a.changesJson as unknown as AmendmentChange[]));
    const plain = (x: ReturnType<typeof applyAmendments>) => ({ fields: x.fields, vitals: Object.fromEntries(x.vitals) });
    return {
      visitRecordId: rec.id,
      status: rec.status,
      signedAt: rec.signedAt?.toISOString() ?? null,
      original: plain(original),
      current: plain(current),
      amendments: list.map((a) => ({ id: a.id, version: a.version, reason: a.reason, authorId: a.authorId, createdAt: a.createdAt.toISOString(), changes: a.changesJson })),
    };
  }
}

type Rec = { assessment: string | null; intervention: string | null; evaluation: string | null; freeText: string | null; medicationFreeText: string | null; checklistJson: Prisma.JsonValue; vitals: { id: string; systolic: number | null; diastolic: number | null; pulse: number | null; temperatureC: Prisma.Decimal | null; spo2: number | null; respiratoryRate: number | null; glucoseMgDl: number | null; painScore: number | null }[] };

/** Pure: the record's values after applying amendment change lists in order. */
export function applyAmendments(rec: Rec, amendments: AmendmentChange[][]) {
  const fields: Record<Field, unknown> = { assessment: rec.assessment, intervention: rec.intervention, evaluation: rec.evaluation, freeText: rec.freeText, medicationFreeText: rec.medicationFreeText, checklist: rec.checklistJson };
  const vitals = new Map<string, Record<VitalField, number | null>>(
    rec.vitals.map((v) => [v.id, { systolic: v.systolic, diastolic: v.diastolic, pulse: v.pulse, temperatureC: v.temperatureC != null ? Number(v.temperatureC) : null, spo2: v.spo2, respiratoryRate: v.respiratoryRate, glucoseMgDl: v.glucoseMgDl, painScore: v.painScore }]),
  );
  for (const list of amendments) {
    for (const c of list) {
      if ("vitalsId" in c) {
        const v = vitals.get(c.vitalsId);
        if (v) v[c.field] = c.after;
      } else fields[c.field] = c.after;
    }
  }
  return { fields, vitals };
}
