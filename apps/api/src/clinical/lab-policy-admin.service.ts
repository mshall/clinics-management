import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { JwtUser } from "../auth/jwt-user";
import { UserRole } from "@prisma/client";
import { effectiveRoles, isTenantOwnerPrincipal } from "../common/effective-roles";
import { PrismaService } from "../prisma/prisma.service";
import { LAB_GATE_SETTING_KEY } from "./lab-orders.service";

export const MAX_TENANT_POLICY_RULES = 200;
type Kind = "LOINC" | "CODE" | "NAME";

/** A LOINC number looks like 2345-7; a code or a name is free text but bounded. */
export function normalisePolicyValue(kind: Kind, raw: string): string {
  const v = (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (v.length < 2 || v.length > 120) throw new BadRequestException({ message: "The value must be 2 to 120 characters", errorCode: "LAB_POLICY_VALUE" });
  if (kind === "LOINC" && !/^\d{1,7}-\d$/.test(v)) throw new BadRequestException({ message: "A LOINC number looks like 2345-7", errorCode: "LOINC_FORMAT" });
  return v;
}

/**
 * Organisation view and edit of the restricted-test list. The platform rows are read-only here. The organisation can ADD blocks freely (stricter is always allowed), but anything that
 * WEAKENS the list (an ALLOW rule, or switching off one of its own BLOCK rules) needs the organisation owner and is audited. The gate mode is shown, never changed here (the platform sets it).
 */
@Injectable()
export class LabPolicyAdminService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async overview(tenantId: string) {
    const [tenant, rows] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { labOrderRequireVerifiedPrescriber: true, market: { select: { clinicalConfig: true } } } }),
      this.prisma.labTestPolicy.findMany({ where: { OR: [{ tenantId: null }, { tenantId }] }, orderBy: [{ tenantId: "asc" }, { createdAt: "asc" }] }),
    ]);
    const cfg = (tenant?.market?.clinicalConfig && typeof tenant.market.clinicalConfig === "object" ? tenant.market.clinicalConfig : {}) as Record<string, unknown>;
    return {
      gate: { setting: LAB_GATE_SETTING_KEY, mode: tenant?.labOrderRequireVerifiedPrescriber ?? "ENFORCE", changedBy: "PLATFORM" as const },
      validity: { defaultDays: Number.isFinite(Number(cfg.labOrderValidityDays)) && Number(cfg.labOrderValidityDays) >= 1 ? Math.min(Math.floor(Number(cfg.labOrderValidityDays)), 365) : 30, caps: { URGENT: 7, STAT: 2 } },
      rules: rows.map((r) => ({ id: r.id, scope: r.tenantId ? ("ORGANISATION" as const) : ("PLATFORM" as const), matchKind: r.matchKind, matchValue: r.matchValue, classification: r.classification, effect: r.effect, reason: r.reason, source: r.source, active: r.active, createdAt: r.createdAt, editable: r.tenantId === tenantId })),
    };
  }

  /** Organisation administrators: the owner, group admins and group supervisors. A treating doctor changes no safety list. */
  private requireAdmin(user: JwtUser) {
    if (!isTenantOwnerPrincipal(user) && !effectiveRoles(user).some((r) => r === UserRole.GROUP_ADMIN || r === UserRole.GROUP_SUPERVISOR)) throw new ForbiddenException({ message: "Only organisation administrators can change the restricted-test list", errorCode: "LAB_POLICY_ADMIN_ONLY" });
  }

  private requireOwner(user: JwtUser) {
    if (!isTenantOwnerPrincipal(user)) throw new ForbiddenException({ message: "Only the organisation owner can loosen the restricted-test list", errorCode: "LAB_POLICY_OWNER_ONLY" });
  }

  async add(tenantId: string, user: JwtUser, body: { matchKind: Kind; matchValue: string; classification: "RESTRICTED" | "CONTROLLED"; effect: "BLOCK" | "ALLOW"; reason: string }) {
    this.requireAdmin(user);
    const value = normalisePolicyValue(body.matchKind, body.matchValue);
    const reason = (body.reason ?? "").trim();
    if (reason.length < 3 || reason.length > 300) throw new BadRequestException({ message: "A reason of 3 to 300 characters is required", errorCode: "LAB_POLICY_REASON" });
    if (body.effect === "ALLOW") {
      this.requireOwner(user);
      if (reason.length < 10) throw new BadRequestException({ message: "Allowing a restricted test needs a reason of at least 10 characters", errorCode: "LAB_POLICY_ALLOW_REASON" });
    }
    if ((await this.prisma.labTestPolicy.count({ where: { tenantId, active: true } })) >= MAX_TENANT_POLICY_RULES) throw new ConflictException({ message: "Too many rules", errorCode: "LAB_POLICY_LIMIT" });
    const dup = await this.prisma.labTestPolicy.findFirst({ where: { tenantId, active: true, matchKind: body.matchKind, matchValue: { equals: value, mode: "insensitive" }, effect: body.effect } });
    if (dup) throw new ConflictException({ message: "That rule already exists", errorCode: "LAB_POLICY_DUPLICATE" });
    const row = await this.prisma.labTestPolicy.create({ data: { tenantId, matchKind: body.matchKind, matchValue: value, classification: body.classification, effect: body.effect, reason, source: `ORGANISATION_ADMIN:${user.userId}` } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: body.effect === "ALLOW" ? "LAB_POLICY_ALLOW_ADDED" : "LAB_POLICY_BLOCK_ADDED", resource: "LabTestPolicy", resourceId: row.id, metadata: { matchKind: row.matchKind, matchValue: row.matchValue, classification: row.classification, reason } });
    return row;
  }

  async deactivate(tenantId: string, user: JwtUser, ruleId: string) {
    this.requireAdmin(user);
    const row = await this.prisma.labTestPolicy.findFirst({ where: { id: ruleId, tenantId } });
    if (!row) throw new NotFoundException({ message: "Rule not found (platform rules cannot be changed here)", errorCode: "LAB_POLICY_NOT_FOUND" });
    if (!row.active) return row;
    if (row.effect === "BLOCK") this.requireOwner(user); // loosening
    const out = await this.prisma.labTestPolicy.update({ where: { id: row.id }, data: { active: false } });
    await this.audit.recordEvent({ tenantId, actorId: user.userId, clinicId: null, action: "LAB_POLICY_RULE_DEACTIVATED", resource: "LabTestPolicy", resourceId: row.id, metadata: { effect: row.effect, matchKind: row.matchKind, matchValue: row.matchValue } });
    return out;
  }
}
