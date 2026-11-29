import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, Logger, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { clientIpOf } from "../common/http-hardening";
import { PgRateLimiter } from "../common/pg-rate-limit";
import { consumeRateLimit } from "../common/rate-limit";
import { PrismaService } from "../prisma/prisma.service";

/** ERX P0-4 (clinic side): limits on the public Rx verify routes. Budgets are per IP, per token, and per IP for MISSES (anti-enumeration). */
export const RX_VERIFY_LIMITS = {
  ip: { limit: 60, windowMs: 60_000 },
  token: { limit: 20, windowMs: 60_000 },
  miss: { limit: 15, windowMs: 600_000 },
} as const;

const short = (v: string) => createHash("sha256").update(v, "utf8").digest("hex").slice(0, 16);

export type RxAccessEntry = { event: "rx_verify_access"; route: "verify" | "pdf"; outcome: string; tokenRef: string; ipRef: string; at: string };

/** Access log sink. Entries carry hashed references only: no token, no IP, no patient or prescription data. Replaceable in tests. */
export const rxAccessLog = {
  logger: new Logger("rx-verify"),
  sink: (e: RxAccessEntry): void => rxAccessLog.logger.log(JSON.stringify(e)),
};

export function logRxAccess(route: "verify" | "pdf", outcome: string, token: string, ip: string): void {
  rxAccessLog.sink({ event: "rx_verify_access", route, outcome, tokenRef: short(token).slice(0, 10), ipRef: short(ip).slice(0, 10), at: new Date().toISOString() });
}

@Injectable()
export class RxVerifyThrottle {
  private readonly shared?: PgRateLimiter;
  constructor(@Optional() prisma?: PrismaService) {
    if (prisma) this.shared = new PgRateLimiter(prisma as never);
  }

  private async hit(key: string, p: { limit: number; windowMs: number }): Promise<{ ok: boolean; retryAfterSec: number }> {
    if (this.shared) {
      try {
        return await this.shared.hit(key, p.limit, p.windowMs);
      } catch {
        /* fall back to the per-instance window */
      }
    }
    const r = consumeRateLimit(key, p.limit, p.windowMs);
    return r.ok ? { ok: true, retryAfterSec: 0 } : { ok: false, retryAfterSec: r.retryAfterSec };
  }

  private async blocked(key: string, p: { limit: number; windowMs: number }): Promise<boolean> {
    if (this.shared) {
      try {
        return !(await this.shared.blocked(key, p.limit, p.windowMs)).ok;
      } catch {
        /* fall through */
      }
    }
    return false;
  }

  /** Returns a retry-after (seconds) when the request must be refused. */
  async admit(ip: string, token: string): Promise<number | null> {
    const a = await this.hit(`rxv:ip:${short(ip)}`, RX_VERIFY_LIMITS.ip);
    if (!a.ok) return a.retryAfterSec;
    const b = await this.hit(`rxv:tok:${short(token)}`, RX_VERIFY_LIMITS.token);
    if (!b.ok) return b.retryAfterSec;
    if (await this.blocked(`rxv:miss:${short(ip)}`, RX_VERIFY_LIMITS.miss)) return Math.ceil(RX_VERIFY_LIMITS.miss.windowMs / 2000);
    return null;
  }

  async recordMiss(ip: string): Promise<void> {
    await this.hit(`rxv:miss:${short(ip)}`, RX_VERIFY_LIMITS.miss);
  }
}

@Injectable()
export class RxVerifyRateLimitGuard implements CanActivate {
  constructor(private readonly throttle: RxVerifyThrottle) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<{ params?: { token?: string }; headers?: Record<string, string>; socket?: { remoteAddress?: string }; ip?: string }>();
    const retry = await this.throttle.admit(clientIpOf(req), String(req.params?.token ?? ""));
    if (retry !== null) {
      logRxAccess("verify", "RATE_LIMITED", String(req.params?.token ?? ""), clientIpOf(req));
      throw new HttpException({ message: "Too many requests", errorCode: "RATE_LIMITED", retryAfterSec: retry }, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
