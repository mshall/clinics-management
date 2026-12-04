import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { VisitPlanService } from "./visit-plan.service";

export const VISIT_PLAN_RENEW_TICK_MS = 60 * 60_000; // hourly; a renewal is due a week before a period ends

/** Renews monthly visit-plan subscriptions (skipped under NODE_ENV=test or KIORLY_DISABLE_SCHEDULERS=1). Multi-instance safe: the period move is a guarded update. */
@Injectable()
export class VisitPlanScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(VisitPlanScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  constructor(private readonly plans: VisitPlanService) {}
  onModuleInit() {
    if (process.env.NODE_ENV === "test" || process.env.KIORLY_DISABLE_SCHEDULERS === "1") return;
    this.timer = setInterval(() => void this.run(), VISIT_PLAN_RENEW_TICK_MS);
    this.timer.unref?.();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async run(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try { const r = await this.plans.renewDue(now); if (r.renewed) this.log.log(`renewed ${r.renewed} subscription(s), ${r.incomplete} incomplete`); }
    catch (e) { this.log.warn(e instanceof Error ? e.message : String(e)); }
    finally { this.running = false; }
  }
}
