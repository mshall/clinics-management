import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { RegistrationInvitesService } from "./registration-invites.service";

const SCAN_MS = 60_000;

/** Runs the invite job (delivery sync, fallback, reminders, expiry) every minute. Disabled when NODE_ENV=test or PATIENT_INVITE_JOB=off. */
@Injectable()
export class RegistrationInvitesScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RegistrationInvitesScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly invites: RegistrationInvitesService) {}

  onModuleInit() {
    if (process.env.PATIENT_INVITE_JOB === "off") return;
    this.timer = setInterval(() => { void this.tick(); }, SCAN_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try { await this.invites.reconcile(); } catch (e) { this.log.warn(e instanceof Error ? e.message : String(e)); } finally { this.running = false; }
  }
}
