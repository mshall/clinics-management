import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Request } from "express";
import { clientIpOf } from "../common/http-hardening";
import { PgRateLimiter } from "../common/pg-rate-limit";
import { MARKETPLACE_HMAC_MAX_SKEW_MS, marketplaceCanonicalString, marketplaceSignedBody, sha256BodyHex, verifyMarketplaceSignature } from "../marketplace/marketplace-hmac";
import { PrismaService } from "../prisma/prisma.service";
import { parseIntakePartners, type IntakePartner } from "./lab-external-intake";

export const LAB_INTAKE_LIMITS = {
  /** requests per partner key per minute (a successful intake is a handful per day in practice) */
  key: { limit: 60, windowMs: 60_000 },
  /** failed authentications per client address per 10 minutes, then everything from that address is refused */
  miss: { limit: 10, windowMs: 600_000 },
} as const;

const short = (v: string) => createHash("sha256").update(v, "utf8").digest("hex").slice(0, 16);
const header = (req: Request, n: string) => {
  const v = req.headers[n];
  return (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined)?.trim();
};
const authFailed = () => new UnauthorizedException({ message: "Intake authentication failed", errorCode: "INTAKE_AUTH_FAILED" });

/**
 * Signed, rate-limited, fail-closed gate of the external-doctor intake. Every failure (unknown or missing key, stale timestamp, wrong signature, replayed nonce, no partners configured)
 * is the SAME 401, so a caller learns nothing about which keys exist. Failures are counted per client address and a noisy address is refused with 429 before any signature work.
 * Order: miss budget, headers, key lookup, skew, signature over the raw bytes, one-time nonce, per-key rate limit.
 */
@Injectable()
export class LabIntakeGuard implements CanActivate {
  private readonly limiter: PgRateLimiter;
  constructor(private readonly prisma: PrismaService) {
    this.limiter = new PgRateLimiter(prisma as never);
  }

  private partners(): Map<string, IntakePartner> {
    return parseIntakePartners(process.env.LAB_INTAKE_PARTNERS);
  }

  private async miss(ip: string): Promise<never> {
    await this.limiter.hit(`labint:miss:${short(ip)}`, LAB_INTAKE_LIMITS.miss.limit, LAB_INTAKE_LIMITS.miss.windowMs).catch(() => undefined);
    throw authFailed();
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { rawBody?: Buffer; labIntakePartner?: IntakePartner }>();
    const ip = clientIpOf(req);
    const blocked = await this.limiter.blocked(`labint:miss:${short(ip)}`, LAB_INTAKE_LIMITS.miss.limit, LAB_INTAKE_LIMITS.miss.windowMs);
    if (!blocked.ok) throw new HttpException({ message: "Too many failed attempts", errorCode: "INTAKE_RATE_LIMITED", retryAfterSec: blocked.retryAfterSec }, HttpStatus.TOO_MANY_REQUESTS);

    const keyId = header(req, "x-kiorly-key-id");
    const timestamp = header(req, "x-kiorly-timestamp");
    const nonce = header(req, "x-kiorly-nonce");
    const signature = header(req, "x-kiorly-signature");
    if (!keyId || !timestamp || !nonce || !signature || nonce.length < 16 || nonce.length > 80) return this.miss(ip);
    const partner = this.partners().get(keyId);
    if (!partner) return this.miss(ip);
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MARKETPLACE_HMAC_MAX_SKEW_MS) return this.miss(ip);

    const canonical = marketplaceCanonicalString({ timestamp, nonce, method: req.method, path: (req.originalUrl ?? req.url).split("?")[0] ?? req.url, bodySha256: sha256BodyHex(marketplaceSignedBody(req.rawBody, req.body)) });
    if (!verifyMarketplaceSignature(partner.secret, canonical, signature)) return this.miss(ip);

    // the signature is good: only now burn the nonce (an attacker without the secret cannot use up nonces)
    const inserted = await this.prisma.$executeRawUnsafe(`INSERT INTO "MarketplaceNonce" ("clientId","nonce","expiresAt") VALUES ($1,$2,$3) ON CONFLICT ("clientId","nonce") DO NOTHING`, `labintake:${keyId}`, nonce, new Date(Date.now() + 2 * MARKETPLACE_HMAC_MAX_SKEW_MS));
    if (!inserted) return this.miss(ip);

    const k = await this.limiter.hit(`labint:key:${short(keyId)}`, LAB_INTAKE_LIMITS.key.limit, LAB_INTAKE_LIMITS.key.windowMs);
    if (!k.ok) throw new HttpException({ message: "Rate limit exceeded", errorCode: "INTAKE_RATE_LIMITED", retryAfterSec: k.retryAfterSec }, HttpStatus.TOO_MANY_REQUESTS);
    req.labIntakePartner = partner;
    return true;
  }
}
