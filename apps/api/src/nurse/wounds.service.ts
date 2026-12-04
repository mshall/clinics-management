import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { readClinicalMedia, storeClinicalMedia, type StoredMedia } from "../clinical/clinical-media.contract";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import { UPLOAD_BLOB_STORAGE, type UploadBlobStorage } from "../storage/upload-blob.storage.contract";
import { assertClinicalWriter, trimText } from "./wc-nurse-scope";

export const WOUND_CARE_FLAG = "nurse.wound_care";
export const WOUND_KINDS = ["PRESSURE_INJURY", "DIABETIC_FOOT", "VENOUS", "ARTERIAL", "SURGICAL", "TRAUMATIC", "BURN", "OTHER"] as const;
export const PRESSURE_STAGES = ["STAGE_1", "STAGE_2", "STAGE_3", "STAGE_4", "UNSTAGEABLE", "DEEP_TISSUE"] as const;
export const EXUDATE = ["NONE", "LOW", "MODERATE", "HIGH"] as const;
export const TISSUE_KEYS = ["granulation", "slough", "necrotic", "epithelial"] as const;
const MAX_PHOTOS = 4;

/** Elliptical area estimate of a wound (mm2): pi/4 x length x width (the usual bedside approximation). */
export const woundArea = (lengthMm: number, widthMm: number) => Math.round((Math.PI / 4) * lengthMm * widthMm);

/** Healing trend: area change from the first to the latest measurement, in percent (negative = smaller = healing). Null with fewer than two points. */
export function healingTrend(points: { at: Date; areaMm2: number }[]) {
  if (points.length < 2) return null;
  const s = [...points].sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = s[0]!.areaMm2;
  const last = s.at(-1)!.areaMm2;
  const pct = first > 0 ? Math.round(((last - first) / first) * 1000) / 10 : null;
  const weeks = Math.max(1, (s.at(-1)!.at.getTime() - s[0]!.at.getTime()) / (7 * 86_400_000));
  return { firstAreaMm2: first, latestAreaMm2: last, changePct: pct, perWeekMm2: Math.round((last - first) / weeks), direction: last < first ? "SMALLER" : last > first ? "LARGER" : "UNCHANGED" };
}

/**
 * N02 — wound care (flag nurse.wound_care, orgScope NURSE): a wound followed over time with dated measurements (length, width, depth, area, exudate, tissue
 * percentages, infection signs, pain) and photos stored outside the database (shared clinical media, malware-scanned). The healing trend is shareable with
 * the doctor through the existing referral and record-share paths (the summary carries numbers only, no photo bytes).
 */
@Injectable()
export class WoundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(UPLOAD_BLOB_STORAGE) private readonly storage: UploadBlobStorage,
    @Optional() private readonly flags?: FeatureFlagsService,
  ) {}

  private async gate(tenantId: string) {
    if (this.flags) await requireFeature(this.flags, tenantId, WOUND_CARE_FLAG);
  }

  async create(tenantId: string, user: JwtUser, b: { patientId: string; site: string; side?: string; kind: string; stage?: string; onsetOn?: string }) {
    await this.gate(tenantId);
    assertClinicalWriter(user);
    if (!(WOUND_KINDS as readonly string[]).includes(b.kind)) throw new BadRequestException(`kind must be one of ${WOUND_KINDS.join(", ")}`);
    if (b.kind === "PRESSURE_INJURY" && !(PRESSURE_STAGES as readonly string[]).includes(b.stage ?? "")) throw new BadRequestException(`A pressure injury needs a stage: ${PRESSURE_STAGES.join(", ")}`);
    if (b.kind !== "PRESSURE_INJURY" && b.stage) throw new BadRequestException("Only pressure injuries are staged");
    const site = trimText(b.site, 120);
    if (!site) throw new BadRequestException("site is required (for example: left heel, sacrum)");
    const p = await this.prisma.patient.findFirst({ where: { id: b.patientId, tenantId, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundException("Patient not found");
    const onset = b.onsetOn ? new Date(b.onsetOn) : null;
    if (onset && (Number.isNaN(onset.getTime()) || onset.getTime() > Date.now() + 86_400_000)) throw new BadRequestException("onsetOn must be a past date");
    const w = await this.prisma.wound.create({ data: { tenantId, patientId: b.patientId, site, side: trimText(b.side, 20) || null, kind: b.kind, stage: b.stage ?? null, onsetOn: onset, createdById: user.userId } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "wound.created", resource: "Wound", resourceId: w.id, metadata: { kind: b.kind } });
    return this.get(tenantId, w.id);
  }

  async measure(tenantId: string, user: JwtUser, woundId: string, b: { lengthMm: number; widthMm: number; depthMm?: number; exudate: string; tissue?: Record<string, number>; infectionSigns?: boolean; painScore?: number; note?: string; appointmentId?: string; stage?: string; clientRef?: string }) {
    await this.gate(tenantId);
    assertClinicalWriter(user);
    const w = await this.prisma.wound.findFirst({ where: { id: woundId, tenantId } });
    if (!w) throw new NotFoundException("Wound not found");
    if (w.status !== "OPEN") throw new ConflictException({ code: "WOUND_NOT_OPEN", message: "This wound is closed" });
    const mm = (v: unknown, name: string, max: number, optional = false) => {
      if (v === undefined || v === null) {
        if (optional) return null;
        throw new BadRequestException(`${name} is required`);
      }
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) throw new BadRequestException(`${name} must be whole millimetres 0-${max}`);
      return v;
    };
    const lengthMm = mm(b.lengthMm, "lengthMm", 1000)!;
    const widthMm = mm(b.widthMm, "widthMm", 1000)!;
    const depthMm = mm(b.depthMm, "depthMm", 300, true);
    if (!(EXUDATE as readonly string[]).includes(b.exudate)) throw new BadRequestException(`exudate must be one of ${EXUDATE.join(", ")}`);
    const tissue: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.tissue ?? {})) {
      if (!(TISSUE_KEYS as readonly string[]).includes(k)) throw new BadRequestException(`tissue keys: ${TISSUE_KEYS.join(", ")}`);
      if (!Number.isInteger(v) || v < 0 || v > 100) throw new BadRequestException("tissue percentages are whole numbers 0-100");
      tissue[k] = v;
    }
    if (Object.keys(tissue).length && Object.values(tissue).reduce((s, v) => s + v, 0) !== 100) throw new BadRequestException("tissue percentages must add up to 100");
    if (b.painScore !== undefined && (!Number.isInteger(b.painScore) || b.painScore < 0 || b.painScore > 10)) throw new BadRequestException("painScore must be 0-10");
    if (b.stage !== undefined) {
      if (w.kind !== "PRESSURE_INJURY" || !(PRESSURE_STAGES as readonly string[]).includes(b.stage)) throw new BadRequestException("stage only for pressure injuries, one of " + PRESSURE_STAGES.join(", "));
    }
    if (b.clientRef) {
      const dup = await this.prisma.woundMeasurement.findUnique({ where: { clientRef: b.clientRef } });
      if (dup) return { ...(await this.get(tenantId, woundId)), replayed: true, measurementId: dup.id };
    }
    const m = await this.prisma.$transaction(async (tx) => {
      const row = await tx.woundMeasurement.create({
        data: { tenantId, woundId, appointmentId: b.appointmentId ?? null, lengthMm, widthMm, depthMm, areaMm2: woundArea(lengthMm, widthMm), exudate: b.exudate, tissueJson: tissue, infectionSigns: b.infectionSigns === true, painScore: b.painScore ?? null, note: trimText(b.note, 1000) || null, measuredById: user.userId, clientRef: b.clientRef ?? null },
      });
      if (b.stage && b.stage !== w.stage) await tx.wound.update({ where: { id: woundId }, data: { stage: b.stage } });
      return row;
    });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "wound.measured", resource: "Wound", resourceId: woundId, metadata: { measurementId: m.id, infectionSigns: m.infectionSigns } });
    return { ...(await this.get(tenantId, woundId)), replayed: false, measurementId: m.id };
  }

  async addPhoto(tenantId: string, user: JwtUser, woundId: string, measurementId: string, file: { buffer?: Buffer; size?: number } | undefined) {
    await this.gate(tenantId);
    assertClinicalWriter(user);
    const m = await this.prisma.woundMeasurement.findFirst({ where: { id: measurementId, woundId, tenantId } });
    if (!m) throw new NotFoundException("Measurement not found");
    const photos = (m.photosJson as StoredMedia[] | null) ?? [];
    if (photos.length >= MAX_PHOTOS) throw new ConflictException({ code: "TOO_MANY_PHOTOS", message: `At most ${MAX_PHOTOS} photos per measurement` });
    const stored = await storeClinicalMedia(this.storage, tenantId, "CLINICAL_PHOTO", file);
    await this.prisma.woundMeasurement.update({ where: { id: m.id }, data: { photosJson: [...photos, stored] as unknown as Prisma.InputJsonValue } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "wound.photo_added", resource: "WoundMeasurement", resourceId: m.id, metadata: { sizeBytes: stored.sizeBytes, contentType: stored.contentType } });
    return { measurementId: m.id, photo: { key: stored.key, contentType: stored.contentType, sizeBytes: stored.sizeBytes } };
  }

  /** Photo bytes for the organisation that owns the wound (key must be listed on one of its measurements). */
  async photo(tenantId: string, woundId: string, key: string) {
    await this.gate(tenantId);
    const rows = await this.prisma.woundMeasurement.findMany({ where: { woundId, tenantId }, select: { photosJson: true } });
    const p = rows.flatMap((r) => (r.photosJson as StoredMedia[] | null) ?? []).find((x) => x.key === key);
    if (!p) throw new NotFoundException("Photo not found");
    return { stream: await readClinicalMedia(this.storage, tenantId, key), contentType: p.contentType };
  }

  async close(tenantId: string, user: JwtUser, woundId: string, outcome: "HEALED" | "CLOSED") {
    await this.gate(tenantId);
    assertClinicalWriter(user);
    const n = await this.prisma.wound.updateMany({ where: { id: woundId, tenantId, status: "OPEN" }, data: { status: outcome, healedAt: outcome === "HEALED" ? new Date() : null } });
    if (!n.count) throw new ConflictException({ code: "WOUND_NOT_OPEN", message: "This wound is already closed" });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: `wound.${outcome.toLowerCase()}`, resource: "Wound", resourceId: woundId });
    return this.get(tenantId, woundId);
  }

  async list(tenantId: string, patientId: string) {
    await this.gate(tenantId);
    const ws = await this.prisma.wound.findMany({ where: { tenantId, patientId }, orderBy: { createdAt: "desc" }, include: { measurements: { orderBy: { measuredAt: "asc" } } } });
    return { items: ws.map((w) => this.view(w)) };
  }

  async get(tenantId: string, woundId: string) {
    const w = await this.prisma.wound.findFirst({ where: { id: woundId, tenantId }, include: { measurements: { orderBy: { measuredAt: "asc" } } } });
    if (!w) throw new NotFoundException("Wound not found");
    return this.view(w);
  }

  private view(w: Prisma.WoundGetPayload<{ include: { measurements: true } }>) {
    return {
      id: w.id,
      patientId: w.patientId,
      site: w.site,
      side: w.side,
      kind: w.kind,
      stage: w.stage,
      onsetOn: w.onsetOn?.toISOString().slice(0, 10) ?? null,
      status: w.status,
      healedAt: w.healedAt?.toISOString() ?? null,
      trend: healingTrend(w.measurements.map((m) => ({ at: m.measuredAt, areaMm2: m.areaMm2 }))),
      measurements: w.measurements.map((m) => ({
        id: m.id,
        measuredAt: m.measuredAt.toISOString(),
        appointmentId: m.appointmentId,
        lengthMm: m.lengthMm,
        widthMm: m.widthMm,
        depthMm: m.depthMm,
        areaMm2: m.areaMm2,
        exudate: m.exudate,
        tissue: m.tissueJson,
        infectionSigns: m.infectionSigns,
        painScore: m.painScore,
        note: m.note,
        photos: ((m.photosJson as StoredMedia[] | null) ?? []).map((p) => ({ key: p.key, contentType: p.contentType, sizeBytes: p.sizeBytes })),
        measuredById: m.measuredById,
      })),
    };
  }
}
