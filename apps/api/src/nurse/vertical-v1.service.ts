import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { AppointmentStatus, Prisma } from "@prisma/client";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import { directAccessAllowed } from "../clinical/physio-pack";
import { programmeOf } from "../clinical/physio-wc.service";
import { instrumentByCode } from "../clinical/instruments/instruments";
import { activePacksFor, FeatureFlagsService } from "../feature-flags/feature-flags-public";
import { FeatureDisabledException } from "../feature-flags/feature-disabled.exception";
import { PASSPORT_REF_SYSTEM } from "../patient-onboarding/onboarding-config";
import { PrismaService } from "../prisma/prisma.service";
import { signEvidenceRequest } from "../kiorex/attribution-evidence.service";
import { statementSigningSecret } from "../kiorex/commission-statement-signing.contract";
import { kiorexApiBase } from "../marketplace/kiorex-connect.service";
import { SLOT_CHANNEL } from "../scheduling/slot-channel";
import { SlotService } from "../scheduling/slot.service";

export type VerticalProduct = "NURSE" | "PHYSIO";
const FLAGS = {
  NURSE: { booking: "nurse.online_booking", forms: "nurse.digital_forms" },
  PHYSIO: { booking: "clinic.physio_online_booking", forms: "clinic.physio_digital_forms" },
} as const;
const minor = (d: Prisma.Decimal | number | null | undefined) => (d == null ? null : Math.round(Number(d) * 100));

/** Canonical JSON (keys sorted, no whitespace, undefined dropped): the estimate digest Kiorex echoes on plan acceptance. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/**
 * N04 family grant check (contracts 1.58.0): the Clinic asks Kiorex `POST /api/v1/vertical/grants/verify {grantRef, orgRef, patientRef}`, signed like the
 * Health Passport partner calls (client key, timestamp, nonce, HMAC; X-Kiorly-Org-Ref = the organisation). The family view answers ONLY when Kiorex says
 * ACTIVE with the VIEW scope. Everything else fails closed (409 GRANT_NOT_ACTIVE): another status, missing VIEW, 403 (flag off at Kiorex), any other HTTP
 * status, a timeout or network error, or Kiorex not configured. Mode `KIOREX_FAMILY_GRANTS=mock` (dev and tests, never production) accepts
 * `kx_cf_mock_<patientRef>` for that patient only.
 */
export interface FamilyGrantVerifier {
  verify(g: { grantRef: string; orgRef: string; patientRef: string }): Promise<{ active: boolean; reason?: string }>;
}

export class KiorexFamilyGrantVerifier implements FamilyGrantVerifier {
  constructor(private readonly env: Record<string, string | undefined> = process.env, private readonly fetchImpl: typeof fetch = fetch) {}
  async verify(g: { grantRef: string; orgRef: string; patientRef: string }) {
    const base = kiorexApiBase(this.env);
    const secret = statementSigningSecret(this.env.KIOREX_OUTBOX_WEBHOOK_SECRET?.trim() ?? "", this.env);
    if (!base || !secret) return { active: false, reason: "KIOREX_NOT_CONFIGURED" };
    const url = new URL(`${base}/vertical/grants/verify`);
    const raw = JSON.stringify({ grantRef: g.grantRef, orgRef: g.orgRef, patientRef: g.patientRef });
    const headers = signEvidenceRequest({ secret, clientKey: this.env.KIOREX_PASSPORT_CLIENT_KEY?.trim() || this.env.KIOREX_EVIDENCE_CLIENT_KEY?.trim() || this.env.KIOREX_MARKETPLACE_CLIENT_KEY?.trim() || "kx_dev_client", method: "POST", path: url.pathname, orgRef: g.orgRef, body: raw });
    try {
      const res = await this.fetchImpl(url, { method: "POST", headers: { ...headers, accept: "application/json", "content-type": "application/json" }, body: raw, signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) return { active: false, reason: `KIOREX_${res.status}` };
      const b = (await res.json().catch(() => null)) as { status?: unknown; scopes?: unknown; expiresAt?: unknown } | null;
      const scopes = Array.isArray(b?.scopes) ? (b!.scopes as unknown[]) : [];
      const notExpired = typeof b?.expiresAt !== "string" || Date.parse(b.expiresAt as string) > Date.now();
      if (b?.status === "ACTIVE" && scopes.includes("VIEW") && notExpired) return { active: true };
      return { active: false, reason: typeof b?.status === "string" ? `GRANT_${b.status}` : "GRANT_UNKNOWN" };
    } catch {
      return { active: false, reason: "KIOREX_UNREACHABLE" };
    }
  }
}

export const familyGrantVerifier = (env: Record<string, string | undefined> = process.env): FamilyGrantVerifier =>
  env.NODE_ENV !== "production" && (env.KIOREX_FAMILY_GRANTS ?? "mock").trim().toLowerCase() === "mock"
    ? { verify: async (g) => ({ active: g.grantRef === `kx_cf_mock_${g.patientRef}` }) }
    : new KiorexFamilyGrantVerifier(env);

/**
 * contracts 1.57.0 patient-side reads Kiorex calls on Kiorly Clinic for NURSE-edition and pack_physio organisations (`/vertical/v1`, HMAC-signed by the
 * marketplace guard). A general clinic is never a vertical provider: every organisation route answers 404 for it, so nothing changes for general clinics.
 * Patients are addressed only by the organisation-local Kiorex pseudonym (PatientExternalRef `kiorex-passport`); responses carry no names or contacts.
 */
@Injectable()
export class VerticalV1Service {
  private grants: FamilyGrantVerifier = familyGrantVerifier();
  constructor(
    private readonly prisma: PrismaService,
    private readonly slots: SlotService,
    private readonly audit: AuditService,
    @Optional() private readonly flags?: FeatureFlagsService,
  ) {}

  setFamilyGrantVerifierForTests(v: FamilyGrantVerifier) {
    this.grants = v;
  }

  /** NURSE edition, PHYSIO when the pack is explicitly enabled; null for a general clinic. */
  async productOf(tenantId: string): Promise<VerticalProduct | null> {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { edition: true } });
    if (!t) return null;
    if (t.edition === "NURSE") return "NURSE";
    return (await activePacksFor(this.prisma, tenantId)).includes("pack_physio") ? "PHYSIO" : null;
  }

  private async org(orgRef: string | undefined) {
    if (!orgRef?.trim()) throw new BadRequestException({ code: "ORG_REF_REQUIRED", message: "X-Kiorly-Org-Ref is required" });
    const product = await this.productOf(orgRef.trim());
    if (!product) throw new NotFoundException({ code: "ORG_NOT_FOUND", message: "Unknown provider organisation" });
    return { tenantId: orgRef.trim(), product };
  }

  private async flag(tenantId: string, key: string) {
    if (!this.flags) return;
    const r = await this.flags.evaluate(tenantId, key);
    if (!r.effective) throw new FeatureDisabledException(key, r.scope ?? "org");
  }

  private async patient(tenantId: string, patientRef: string) {
    const ref = await this.prisma.patientExternalRef.findFirst({ where: { tenantId, system: PASSPORT_REF_SYSTEM, value: patientRef }, select: { patientId: true } });
    if (!ref) throw new NotFoundException({ code: "PATIENT_NOT_FOUND", message: "Unknown patient" });
    return ref.patientId;
  }

  private async timezone(tenantId: string) {
    return (await this.prisma.clinic.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { timezone: true } }))?.timezone ?? "Africa/Cairo";
  }

  // ---------------------------------------------------------------- S01 reads
  async providers(product: string) {
    if (product !== "NURSE" && product !== "PHYSIO") throw new BadRequestException("product must be NURSE or PHYSIO for Kiorly Clinic");
    const candidates =
      product === "NURSE"
        ? await this.prisma.tenant.findMany({ where: { edition: "NURSE" }, select: { id: true }, take: 500 })
        : (await this.prisma.tenantEntitlementOverride.findMany({ where: { key: "pack_physio" }, select: { tenantId: true }, take: 500 })).map((r) => ({ id: r.tenantId }));
    const items = [];
    for (const c of candidates) {
      if ((await this.productOf(c.id)) !== product) continue;
      if (this.flags && !(await this.flags.evaluate(c.id, FLAGS[product].booking)).effective) continue;
      const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: c.id }, select: { name: true, nameAr: true } });
      const clinic = await this.prisma.clinic.findFirst({ where: { tenantId: c.id }, orderBy: { createdAt: "asc" }, select: { city: true, timezone: true } });
      const home = await this.prisma.appointmentType.count({ where: { tenantId: c.id, serviceLocation: "HOME", isActive: true } });
      items.push({ orgRef: c.id, name: t.name.slice(0, 160), ...(t.nameAr ? { nameAr: t.nameAr.slice(0, 160) } : {}), ...(clinic?.city ? { area: clinic.city.slice(0, 80) } : {}), timezone: clinic?.timezone ?? "Africa/Cairo", homeVisits: home > 0 });
    }
    return { items };
  }

  async services(orgRef: string | undefined) {
    const { tenantId, product } = await this.org(orgRef);
    await this.flag(tenantId, FLAGS[product].booking);
    const [types, tenant] = await Promise.all([
      this.prisma.appointmentType.findMany({ where: { tenantId, isActive: true, marketplaceBookable: true }, orderBy: { nameEn: "asc" } }),
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true, market: { select: { clinicalConfig: true } } } }),
    ]);
    // physiotherapy without a doctor's referral only where the market allows direct access (FD rule): otherwise never listed as self-bookable
    const physioSelf = product === "PHYSIO" ? directAccessAllowed(tenant.market?.clinicalConfig) : true;
    return {
      items: types.map((x) => ({
        serviceRef: x.id,
        name: x.nameEn.slice(0, 160),
        ...(x.nameAr ? { nameAr: x.nameAr.slice(0, 160) } : {}),
        durationMinutes: Math.max(5, Math.min(480, x.durationMinutes)),
        atHome: x.serviceLocation === "HOME",
        priceMinor: minor(x.feeAmount),
        currency: tenant.baseCurrency ?? "EGP",
        depositMinor: minor((x as { depositAmount?: Prisma.Decimal | null }).depositAmount ?? null),
        selfBookable: physioSelf,
      })),
    };
  }

  async freeSlots(orgRef: string | undefined, q: { serviceRef?: string; from?: string; to?: string; clinicianRef?: string }) {
    const { tenantId, product } = await this.org(orgRef);
    await this.flag(tenantId, FLAGS[product].booking);
    const from = new Date(q.from ?? ""), to = new Date(q.to ?? "");
    if (!q.serviceRef || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new BadRequestException("serviceRef, from and to are required");
    if (to.getTime() - from.getTime() > 31 * 86_400_000) throw new BadRequestException("At most 31 days per call");
    const type = await this.prisma.appointmentType.findFirst({ where: { id: q.serviceRef, tenantId, isActive: true, marketplaceBookable: true }, select: { id: true, clinicId: true } });
    if (!type) throw new NotFoundException({ code: "SERVICE_NOT_FOUND", message: "Unknown service" });
    const profession = product === "NURSE" ? "NURSE" : "PHYSIOTHERAPIST";
    const clinicians = q.clinicianRef
      ? await this.prisma.user.findMany({ where: { id: q.clinicianRef, tenantId, deletedAt: null }, select: { id: true } })
      : await this.prisma.user.findMany({ where: { tenantId, deletedAt: null, deactivatedAt: null, profession }, select: { id: true }, take: 10 });
    const clinicId = type.clinicId ?? (await this.prisma.clinic.findFirst({ where: { tenantId }, select: { id: true } }))?.id;
    if (!clinicId) return { items: [] };
    const items: { startsAt: string; endsAt: string; clinicianRef: string }[] = [];
    for (const c of clinicians) {
      const r = await this.slots.getSlots({ tenantId, clinicId, clinicianId: c.id, typeId: type.id, from, to, channel: SLOT_CHANNEL.MARKETPLACE }).catch(() => ({ slots: [] as { startsAt: string | Date; endsAt: string | Date }[] }));
      for (const s of r.slots) items.push({ startsAt: new Date(s.startsAt).toISOString(), endsAt: new Date(s.endsAt).toISOString(), clinicianRef: c.id });
    }
    items.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return { items: items.slice(0, 500) };
  }

  // ---------------------------------------------------------------- S03 / T02 forms due
  /** Outcome questionnaires the provider asked the patient to complete (open invites), with the patient's own earlier scores. Nurse: no form engine yet (empty). */
  async formsDue(orgRef: string | undefined, patientRef: string) {
    const { tenantId, product } = await this.org(orgRef);
    await this.flag(tenantId, FLAGS[product].forms);
    const patientId = await this.patient(tenantId, patientRef);
    if (product !== "PHYSIO") return { items: [] };
    const invites = await this.prisma.physioOutcomeInvite.findMany({ where: { tenantId, patientId, completedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "asc" } });
    const scores = await this.prisma.physioOutcomeScore.findMany({ where: { tenantId, patientId }, orderBy: { scoredAt: "asc" } });
    const seen = new Set<string>();
    const items = [];
    for (const inv of invites) {
      if (seen.has(inv.instrument)) continue;
      seen.add(inv.instrument);
      const inst = instrumentByCode(inv.instrument);
      if (!inst) continue;
      const mine = scores.filter((s) => s.instrument === inv.instrument);
      items.push({ templateRef: `instrument:${inst.code}`, version: inst.version, kind: "OUTCOME", title: inst.name.en, titleAr: inst.name.ar, dueBy: inv.expiresAt.toISOString(), reason: "OUTCOME_CHECK", ...(mine.length ? { lastSubmittedAt: mine.at(-1)!.scoredAt.toISOString() } : {}), scores: mine.map((s) => ({ at: s.scoredAt.toISOString(), score: Number(s.score), max: inst.maxScore, band: s.band })) });
    }
    return { items };
  }

  // ---------------------------------------------------------------- S16 plans
  async plans(orgRef: string | undefined, patientRef: string) {
    const { tenantId, product } = await this.org(orgRef);
    const patientId = await this.patient(tenantId, patientRef);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true } });
    const currency = tenant.baseCurrency ?? "EGP";
    const out = [];
    const state = (s: string) => (s === "DISCHARGED" || s === "ENDED" ? "COMPLETED" : "IN_PROGRESS");
    const view = (planRef: string, kind: "TREATMENT" | "CARE" | "PROGRAMME", title: string, titleAr: string | undefined, st: string, planned: number, done: number) => {
      const estimate = { currency, lines: [] as unknown[], totalMinor: null, patientShareMinor: null };
      return { planRef, version: 1, kind, title: title.slice(0, 160), ...(titleAr ? { titleAr } : {}), state: state(st), phases: [{ phase: 1, title: title.slice(0, 160), ...(titleAr ? { titleAr } : {}), items: [{ ref: planRef.slice(0, 80), label: title.slice(0, 160), ...(titleAr ? { labelAr: titleAr } : {}), sessionsPlanned: planned, sessionsDone: done, status: st }] }], estimate, estimateSha256: createHash("sha256").update(canonicalJson(estimate)).digest("hex") };
    };
    if (product === "PHYSIO") {
      for (const p of await this.prisma.physioTreatmentPlan.findMany({ where: { tenantId, patientId }, orderBy: { createdAt: "desc" } })) out.push(view(p.id, "TREATMENT", "Physiotherapy plan", "خطة العلاج الطبيعي", p.status, p.sessionCount, p.sessionsCompleted));
    }
    for (const c of await this.prisma.carePlan.findMany({ where: { tenantId, patientId }, orderBy: { createdAt: "desc" } })) out.push(view(c.id, "CARE", c.title, undefined, c.status, c.visitsTotal, c.visitsDone));
    return { items: out };
  }

  // ---------------------------------------------------------------- T03 programmes and adherence
  async programmes(orgRef: string | undefined, patientRef: string) {
    const { tenantId, product } = await this.org(orgRef);
    if (product !== "PHYSIO") throw new NotFoundException({ code: "NOT_A_PHYSIO_PROVIDER", message: "Home exercise programmes are physiotherapy only" });
    await this.flag(tenantId, "clinic.physio_hep_app");
    const patientId = await this.patient(tenantId, patientRef);
    const tz = await this.timezone(tenantId);
    const plans = await this.prisma.physioTreatmentPlan.findMany({ where: { tenantId, patientId, status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
    const items = [];
    for (const p of plans) {
      const ex = programmeOf(p.homeProgramme);
      if (!ex.length) continue;
      const logs = await this.prisma.hepAdherenceLog.findMany({ where: { tenantId, planId: p.id }, orderBy: { doneOn: "asc" } });
      items.push({
        programmeRef: p.id,
        title: "Home exercise programme",
        titleAr: "برنامج التمارين المنزلية",
        startsOn: DateTime.fromJSDate(p.createdAt, { zone: tz }).toISODate()!,
        timezone: tz,
        exercises: ex.map((e) => ({ ref: e.ref.slice(0, 80), name: e.nameEn.slice(0, 160), nameAr: e.nameAr.slice(0, 160), sets: Math.max(1, Math.min(20, e.sets ?? 1)), ...(e.reps ? { reps: e.reps } : {}), ...(e.holdSeconds ? { holdSeconds: e.holdSeconds } : {}), perDay: Math.max(1, Math.min(10, e.timesPerDay ?? 1)), days: [0, 1, 2, 3, 4, 5, 6] })),
        log: logs.map((l) => ({ date: l.doneOn.toISOString().slice(0, 10), exerciseRef: l.exerciseRef, done: Math.max(1, Math.min(10, l.rounds)) })),
      });
    }
    return { items };
  }

  /** Kiorex relays the patient's tick: today or yesterday (clinic time), an exercise of the programme, at most its rounds per day. Idempotent per day and exercise. */
  async logAdherence(orgRef: string | undefined, programmeRef: string, idemKey: string | undefined, b: { patientRef: string; date: string; exerciseRef: string; done: number; tickRef: string }, now = new Date()) {
    const { tenantId, product } = await this.org(orgRef);
    if (product !== "PHYSIO") throw new NotFoundException({ code: "NOT_A_PHYSIO_PROVIDER", message: "Home exercise programmes are physiotherapy only" });
    await this.flag(tenantId, "clinic.physio_hep_app");
    if (!idemKey || idemKey.length < 8) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_REQUIRED", message: "Idempotency-Key is required" });
    const patientId = await this.patient(tenantId, b.patientRef);
    const plan = await this.prisma.physioTreatmentPlan.findFirst({ where: { id: programmeRef, tenantId } });
    if (!plan || plan.patientId !== patientId) throw new NotFoundException({ code: "PROGRAMME_NOT_FOUND", message: "Unknown programme" });
    const tz = await this.timezone(tenantId);
    const today = DateTime.fromJSDate(now, { zone: tz }).toISODate()!;
    const yesterday = DateTime.fromJSDate(now, { zone: tz }).minus({ days: 1 }).toISODate()!;
    const ex = programmeOf(plan.homeProgramme).find((e) => e.ref === b.exerciseRef);
    const perDay = Math.max(1, Math.min(10, ex?.timesPerDay ?? 1));
    if (plan.status !== "ACTIVE" || !ex || ![today, yesterday].includes(b.date) || !Number.isInteger(b.done) || b.done < 1 || b.done > perDay) {
      throw new ConflictException({ code: "TICK_REFUSED", message: "Date not allowed, exercise not due that day, or above the daily rounds" });
    }
    const where = { planId_exerciseRef_doneOn: { planId: plan.id, exerciseRef: b.exerciseRef, doneOn: new Date(b.date) } };
    const data = { rounds: b.done, tickRef: b.tickRef.slice(0, 128) };
    await this.prisma.hepAdherenceLog
      .upsert({ where, create: { tenantId, planId: plan.id, exerciseRef: b.exerciseRef, doneOn: new Date(b.date), ...data }, update: data })
      .catch((e: unknown) => {
        if ((e as { code?: string })?.code === "P2002") return this.prisma.hepAdherenceLog.update({ where, data });
        throw e;
      });
    return { ok: true };
  }

  // ---------------------------------------------------------------- N04 family view
  /** Only what the owner's grant covers: schedule, care plan title, family-facing visit summaries (tasks done), invoice totals. Every read is audited. */
  async familyView(orgRef: string | undefined, patientRef: string, grantRef: string | undefined) {
    const { tenantId, product } = await this.org(orgRef);
    if (product !== "NURSE") throw new NotFoundException({ code: "NOT_A_NURSE_PROVIDER", message: "The family view is for Nurse providers" });
    await this.flag(tenantId, "nurse.family_portal");
    if (!grantRef || grantRef.length < 4) throw new BadRequestException("grantRef is required");
    const patientId = await this.patient(tenantId, patientRef);
    const g = await this.grants.verify({ grantRef, orgRef: tenantId, patientRef });
    if (!g.active) throw new ConflictException({ code: "GRANT_NOT_ACTIVE", message: "The family grant is revoked, expired or not for this patient", ...(g.reason ? { reason: g.reason } : {}) });
    const now = new Date();
    const [appts, shifts, plan, records, invoices] = await Promise.all([
      this.prisma.appointment.findMany({ where: { tenantId, patientId, startsAt: { gte: new Date(now.getTime() - 30 * 86_400_000), lt: new Date(now.getTime() + 60 * 86_400_000) }, status: { not: AppointmentStatus.CANCELLED } }, orderBy: { startsAt: "asc" }, take: 100, select: { id: true, startsAt: true, endsAt: true, status: true } }),
      this.prisma.shiftBooking.findMany({ where: { tenantId, patientId, startsAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } }, orderBy: { startsAt: "asc" }, take: 100 }),
      this.prisma.carePlan.findFirst({ where: { tenantId, patientId, status: { in: ["ACTIVE", "PAUSED"] } }, orderBy: { createdAt: "desc" }, select: { title: true } }),
      this.prisma.visitRecord.findMany({ where: { tenantId, patientId, status: "SIGNED" }, orderBy: { signedAt: "desc" }, take: 20 }),
      this.prisma.invoice.findMany({ where: { tenantId, patientId }, orderBy: { issueDate: "desc" }, take: 24, include: { lines: { select: { amountPaid: true } }, billingPayments: { select: { totalAmount: true } } } }),
    ]);
    const nurses = await this.prisma.user.findMany({ where: { id: { in: [...new Set(records.map((r) => r.nurseId))] } }, select: { id: true, displayName: true } });
    await this.audit.recordEvent({ tenantId, actorId: null, clinicId: null, action: "family_view.read", resource: "Patient", resourceId: patientId, metadata: { grantRef } });
    return {
      schedule: [
        ...appts.map((a) => ({ ref: a.id, startsAt: a.startsAt.toISOString(), endsAt: (a.endsAt ?? a.startsAt).toISOString(), state: a.status, kind: "VISIT" as const })),
        ...shifts.map((s) => ({ ref: s.id, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), state: s.status, kind: "SHIFT" as const })),
      ].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      carePlan: plan ? { title: plan.title.slice(0, 160), goals: [] as string[] } : null,
      visitSummaries: records.map((r) => {
        const tasks = (Array.isArray(r.checklistJson) ? (r.checklistJson as { task?: string; done?: boolean }[]) : []).filter((x) => x.done && x.task).map((x) => x.task);
        const first = nurses.find((n) => n.id === r.nurseId)?.displayName.split(/\s+/)[0] ?? "";
        return { ref: r.id, at: (r.signedAt ?? r.createdAt).toISOString(), summary: `Visit completed${first ? ` by ${first}` : ""}${tasks.length ? `: ${tasks.join(", ")}` : ""}`.slice(0, 600) };
      }),
      invoices: invoices.map((i) => {
        const total = i.lines.reduce((s, l) => s + Number(l.amountPaid), 0);
        const paid = i.billingPayments.reduce((s, p) => s + Number(p.totalAmount), 0);
        return { invoiceRef: i.id, issuedAt: i.issueDate.toISOString(), totalMinor: Math.round(total * 100), balanceMinor: i.billingPayments.length ? Math.max(0, Math.round((total - paid) * 100)) : 0, currency: i.currency };
      }),
    };
  }
}
