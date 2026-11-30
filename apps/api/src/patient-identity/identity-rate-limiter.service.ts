import { HttpException, HttpStatus, Injectable, Logger } from "@nestjs/common";
import { PgRateLimiter } from "../common/pg-rate-limit";
import { consumeRateLimit } from "../common/rate-limit";
import { PrismaService } from "../prisma/prisma.service";

/** One budget across API instances (Postgres `PgRateLimiter`), falling back to the per-instance window when the table is unavailable. */
@Injectable()
export class IdentityRateLimiter {
  private readonly log = new Logger("identity-rate-limit");
  private readonly shared: PgRateLimiter;

  constructor(prisma: PrismaService) {
    this.shared = new PgRateLimiter(prisma as never);
  }

  async consume(key: string, limit: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfterSec: number }> {
    try {
      const r = await this.shared.hit(key, limit, windowMs);
      return r.ok ? { ok: true } : { ok: false, retryAfterSec: r.retryAfterSec };
    } catch (e) {
      this.log.warn(`shared limiter unavailable, using the per-instance window: ${(e as Error).message}`);
      return consumeRateLimit(key, limit, windowMs);
    }
  }

  /** Throws 429 RATE_LIMITED. */
  async enforce(key: string, limit: number, windowMs: number): Promise<void> {
    const r = await this.consume(key, limit, windowMs);
    if (!r.ok) {
      throw new HttpException({ statusCode: 429, code: "RATE_LIMITED", message: "Too many requests. Try again later.", retryAfterSec: r.retryAfterSec }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
