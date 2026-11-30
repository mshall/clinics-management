import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { RegistrationLinkKind } from "@prisma/client";
import { issueRegistrationLink, verifyRegistrationLink } from "@kiorex/patient-identity";
import type { JwtUser } from "../auth/jwt-user";
import { fetchClinicScopeIds } from "../common/clinic-scope";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { requireFeature } from "../feature-flags/require-feature";
import { PrismaService } from "../prisma/prisma.service";
import { FLAG_SELF_REGISTRATION, loadRegistrationKeyring, type RegistrationKeyring } from "./identity-config";
import { IdentityEventsService } from "./identity-events.service";

/** Every refusal of a public link looks the same: unknown, tampered, expired, revoked, replayed or wrong branch. */
export const REGISTRATION_LINK_UNAVAILABLE = "REGISTRATION_LINK_UNAVAILABLE";

export interface ResolvedRegistrationLink {
  id: string;
  tenantId: string;
  clinicId: string;
  kind: RegistrationLinkKind;
}

function unverifiedTenantOf(token: string): string | null {
  // Only used to pick the tenant the signature is then verified against: a forged tid fails the signature check.
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3 || parts[1]!.length > 2048) return null;
  try {
    const tid = (JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { tid?: unknown })?.tid;
    return typeof tid === "string" && tid ? tid : null;
  } catch { return null; }
}

@Injectable()
export class RegistrationLinksService {
  readonly keyring: RegistrationKeyring;

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly events: IdentityEventsService,
  ) {
    // Throws at boot in production when PATIENT_REG_LINK_KEYS is missing or invalid.
    this.keyring = loadRegistrationKeyring();
  }

  private publicBase(): string {
    return (process.env.APP_WEB_URL ?? "http://localhost:5174").replace(/\/+$/, "");
  }

  urlFor(token: string): string {
    return `${this.publicBase()}/register/${token}`;
  }

  private async assertClinicInScope(tenantId: string, user: JwtUser, clinicId: string): Promise<{ id: string; nameEn: string; nameAr: string }> {
    const clinic = await this.prisma.clinic.findFirst({ where: { id: clinicId, tenantId }, select: { id: true, nameEn: true, nameAr: true } });
    if (!clinic) throw new BadRequestException({ code: "CLINIC_NOT_FOUND", message: "Unknown branch" });
    const scope = await fetchClinicScopeIds(this.prisma, tenantId, user);
    if (scope !== null && !scope.includes(clinicId)) throw new ForbiddenException("This branch is outside your scope");
    return clinic;
  }

  async create(tenantId: string, user: JwtUser, input: { clinicId: string; kind: RegistrationLinkKind; ttlSeconds?: number }) {
    await requireFeature(this.flags, tenantId, "patients.self_registration");
    await this.assertClinicInScope(tenantId, user, input.clinicId);
    if (input.kind === "BRANCH_PERMANENT" && input.ttlSeconds !== undefined) throw new BadRequestException({ code: "TTL_NOT_ALLOWED", message: "A branch link does not expire; revoke it instead" });
    const now = new Date();
    const ttl = input.kind === "SESSION" ? (input.ttlSeconds ?? 900) : undefined;
    const row = await this.prisma.registrationLink.create({
      data: {
        tenantId,
        clinicId: input.clinicId,
        kind: input.kind,
        kid: this.keyring.signing.kid,
        expiresAt: ttl ? new Date(now.getTime() + ttl * 1000) : null,
        createdByUserId: user.userId,
      },
    });
    const token = issueRegistrationLink({ tenantId, branchId: input.clinicId, kind: input.kind, ttlSeconds: ttl, nonce: row.id, now }, this.keyring.signing);
    return { ...this.view(row), token, url: this.urlFor(token) };
  }

  private view(r: { id: string; clinicId: string; kind: RegistrationLinkKind; kid: string; revokedAt: Date | null; expiresAt: Date | null; usedAt: Date | null; createdAt: Date }) {
    const now = Date.now();
    const status = r.revokedAt ? "REVOKED" : r.usedAt ? "USED" : r.expiresAt && r.expiresAt.getTime() <= now ? "EXPIRED" : !this.keyring.verifying.some((k) => k.kid === r.kid) || this.keyring.revokedKids.includes(r.kid) ? "KEY_RETIRED" : "ACTIVE";
    return { id: r.id, clinicId: r.clinicId, kind: r.kind, kid: r.kid, status, revokedAt: r.revokedAt, expiresAt: r.expiresAt, usedAt: r.usedAt, createdAt: r.createdAt };
  }

  async list(tenantId: string, user: JwtUser, clinicId?: string) {
    const scope = await fetchClinicScopeIds(this.prisma, tenantId, user);
    if (scope !== null && scope.length === 0) return { items: [] };
    const rows = await this.prisma.registrationLink.findMany({
      where: { tenantId, ...(clinicId ? { clinicId } : {}), ...(scope ? { clinicId: clinicId ? (scope.includes(clinicId) ? clinicId : "__none__") : { in: scope } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { items: rows.map((r) => this.view(r)) };
  }

  /** Re-issues the signed token of a live link (the token itself is never stored) so staff can show the QR code again. */
  async show(tenantId: string, user: JwtUser, id: string) {
    const row = await this.prisma.registrationLink.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException("Link not found");
    await this.assertClinicInScope(tenantId, user, row.clinicId);
    const v = this.view(row);
    if (v.status !== "ACTIVE") throw new BadRequestException({ code: "LINK_NOT_ACTIVE", message: "This link can no longer be shown", status: v.status });
    const key = this.keyring.verifying.find((k) => k.kid === row.kid)!;
    const ttl = row.kind === "SESSION" && row.expiresAt ? Math.max(60, Math.min(3600, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000))) : undefined;
    const token = issueRegistrationLink({ tenantId, branchId: row.clinicId, kind: row.kind, ttlSeconds: ttl, nonce: row.id, now: new Date() }, key);
    return { ...v, token, url: this.urlFor(token) };
  }

  async revoke(tenantId: string, user: JwtUser, id: string) {
    const row = await this.prisma.registrationLink.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException("Link not found");
    await this.assertClinicInScope(tenantId, user, row.clinicId);
    const updated = row.revokedAt ? row : await this.prisma.registrationLink.update({ where: { id }, data: { revokedAt: new Date() } });
    return this.view(updated);
  }

  /**
   * Public: verify a token. Returns null for EVERY failure (signature, key, expiry, revoked, used session, unknown row, wrong branch), so a caller can
   * only tell "works" from "does not work".
   */
  async resolve(token: string, opts: { allowUsedSession?: boolean } = {}): Promise<ResolvedRegistrationLink | null> {
    const tid = unverifiedTenantOf(token);
    if (!tid) return null;
    const v = verifyRegistrationLink(token, this.keyring.verifying, { now: new Date(), tenantId: tid, revokedKids: this.keyring.revokedKids });
    if (!v.ok) return null;
    const row = await this.prisma.registrationLink.findFirst({ where: { id: v.payload.nonce, tenantId: v.payload.tid, clinicId: v.payload.bid } });
    if (!row || row.revokedAt || row.kind !== v.payload.kind || row.kid !== v.payload.kid) return null;
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
    if (row.kind === "SESSION" && row.usedAt && !opts.allowUsedSession) return null;
    return { id: row.id, tenantId: row.tenantId, clinicId: row.clinicId, kind: row.kind };
  }

  /** SESSION links are single use: the first submission claims it atomically. */
  async claimSession(link: ResolvedRegistrationLink): Promise<boolean> {
    if (link.kind !== "SESSION") return true;
    const r = await this.prisma.registrationLink.updateMany({ where: { id: link.id, usedAt: null, revokedAt: null }, data: { usedAt: new Date() } });
    return r.count === 1;
  }

  async publicInfo(link: ResolvedRegistrationLink) {
    const clinic = await this.prisma.clinic.findFirst({ where: { id: link.clinicId, tenantId: link.tenantId }, select: { nameEn: true, nameAr: true, tenant: { select: { name: true, nameAr: true } } } });
    if (!clinic) return null;
    return clinic;
  }

  async emitStarted(link: ResolvedRegistrationLink, submissionId: string) {
    await this.events.emit("PatientRegistrationStarted", { tenantId: link.tenantId, clinicId: link.clinicId, resourceId: submissionId }, { registrationId: submissionId, branchId: link.clinicId, channel: "QR_LINK" });
  }
}
