import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { LicenceExpiryService } from "./licence-expiry.service";

const DAY_MS = 24 * 60 * 60 * 1000;

/** CM08: daily licence-expiry notices. Each organisation is skipped unless clinic.credential_expiry_v2 is ON for it. */
@Injectable()
export class LicenceExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(LicenceExpiryScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private readonly svc: LicenceExpiryService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => void this.runSafe(), DAY_MS);
    setTimeout(() => void this.runSafe(), 60_000).unref?.();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async runSafe() {
    try {
      await this.svc.runDaily();
    } catch (e) {
      this.log.warn(e instanceof Error ? e.message : String(e));
    }
  }
}
