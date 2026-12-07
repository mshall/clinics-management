import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { AppointmentStatus, MessageChannel } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { MessagingService } from "./messaging.service";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { MESSAGING_CONSENT_TRANSACTIONAL } from "../patients/messaging-consent.constants";
import { FeatureFlagsService } from "../feature-flags/feature-flags.service";
import { resolveMarketForTenant } from "../markets/market-resolver";
import { appendCheckinLink } from "../scheduling/prearrival";
import { PrearrivalService } from "../scheduling/prearrival.service";

const SCAN_MS = 60_000;
const WINDOW_MINUTES = 30;

@Injectable()
export class AppointmentReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(AppointmentReminderScheduler.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly consent: MessagingConsentService,
    @Optional() private readonly prearrival?: PrearrivalService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.scan().catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
    }, SCAN_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Enqueue WhatsApp reminder asynchronously (non-blocking). */
  scheduleRemindersForTenant(tenantId: string): void {
    setImmediate(() => {
      void this.scanTenant(tenantId).catch((e) => this.log.warn(e instanceof Error ? e.message : String(e)));
    });
  }

  private async scan(): Promise<void> {
    const tenants = await this.prisma.tenant.findMany({
      where: { whatsAppRemindersEnabled: true },
      select: { id: true, appointmentReminderHoursBefore: true },
    });
    for (const t of tenants) {
      await this.scanTenant(t.id, t.appointmentReminderHoursBefore);
    }
  }

  private async scanTenant(tenantId: string, hoursBefore?: number): Promise<void> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { whatsAppRemindersEnabled: true, appointmentReminderHoursBefore: true },
    });
    if (!tenant || !(await this.featureFlags.isEnabled(tenantId, "whatsapp_reminders"))) return;

    const hours = hoursBefore ?? tenant.appointmentReminderHoursBefore ?? 24;
    const targetStart = new Date(Date.now() + hours * 3600_000);
    const targetEnd = new Date(targetStart.getTime() + WINDOW_MINUTES * 60_000);

    await this.messaging.ensureDefaultTemplates(tenantId);
    const marketCtx = await resolveMarketForTenant(this.prisma, tenantId);

    const appointments = await this.prisma.appointment.findMany({
      where: {
        tenantId,
        status: { in: [AppointmentStatus.CONFIRMED, AppointmentStatus.SCHEDULED] },
        startsAt: { gte: targetStart, lt: targetEnd },
        patient: { phone: { not: "" }, isSample: false },
      },
      include: {
        patient: { select: { id: true, phone: true, firstNameEn: true, lastNameEn: true, firstNameAr: true, lastNameAr: true } },
        clinic: { select: { nameEn: true, nameAr: true, timezone: true } },
      },
      take: 50,
    });

    // CM04 (clinic.patient_profile_v2): the patient's preferred language and channel; while the flag is OFF nothing below changes
    const prefs = new Map<string, { preferredLanguage: string | null; preferredChannel: string | null }>();
    if (appointments.length && (await this.featureFlags.isEnabled(tenantId, "clinic.patient_profile_v2"))) {
      const rows = await this.prisma.patientProfileDetails.findMany({ where: { tenantId, patientId: { in: appointments.map((a) => a.patient.id) } }, select: { patientId: true, preferredLanguage: true, preferredChannel: true } });
      for (const r of rows) prefs.set(r.patientId, r);
    }

    for (const apt of appointments) {
      const phone = apt.patient.phone?.trim();
      if (!phone) continue;
      const pref = prefs.get(apt.patient.id);
      if (pref?.preferredChannel === "SMS") {
        await this.queueSmsPreferred(tenantId, apt, phone, pref.preferredLanguage, hours, marketCtx.timezone);
        continue;
      }
      const existing = await this.prisma.outboundMessage.findFirst({
        where: {
          tenantId,
          appointmentId: apt.id,
          templateKey: "appointment_reminder_whatsapp",
          channel: MessageChannel.WHATSAPP,
        },
      });
      if (existing) continue;

      const transactionalOk = await this.consent.isGranted(
        tenantId,
        apt.patient.id,
        MessageChannel.WHATSAPP,
        MESSAGING_CONSENT_TRANSACTIONAL,
      );
      if (!transactionalOk) continue;

      const tpl = await this.prisma.messageTemplate.findFirst({
        where: {
          tenantId,
          key: "appointment_reminder_whatsapp",
          channel: MessageChannel.WHATSAPP,
          active: true,
        },
      });
      const arabic = pref?.preferredLanguage === "ar";
      const bodyTemplate = arabic
        ? tpl?.bodyAr || "مرحباً {{name}}، تذكير من {{clinic}}: موعدكم {{time}}."
        : tpl?.bodyEn ??
          "Reminder: appointment on {{time}} at {{clinic}}. Reply CONFIRM or CANCEL.";
      const timeZone = apt.clinic.timezone?.trim() || marketCtx.timezone;
      const when = apt.startsAt.toLocaleString(arabic ? "ar-EG" : "en-EG", { timeZone });
      const name = (arabic && apt.patient.firstNameAr ? `${apt.patient.firstNameAr} ${apt.patient.lastNameAr ?? ""}` : `${apt.patient.firstNameEn} ${apt.patient.lastNameEn}`).trim();
      const clinicName = arabic ? apt.clinic.nameAr || apt.clinic.nameEn : apt.clinic.nameEn;
      const variables = { name, clinic: clinicName, time: when };
      const rendered = bodyTemplate
        .replace(/\{\{name\}\}/g, name)
        .replace(/\{\{clinic\}\}/g, clinicName)
        .replace(/\{\{time\}\}/g, when);
      const checkin = this.prearrival ? await this.prearrival.reminderUrl(tenantId, apt.id) : null;
      const body = appendCheckinLink(rendered, checkin, arabic ? "تسجيل الوصول قبل الحضور" : "Check in before you arrive");

      await this.prisma.outboundMessage.create({
        data: {
          tenantId,
          patientId: apt.patient.id,
          appointmentId: apt.id,
          channel: MessageChannel.WHATSAPP,
          templateKey: "appointment_reminder_whatsapp",
          toPhone: phone,
          body,
          variablesJson: variables,
          status: "QUEUED",
          metadata: { hoursBefore: hours, scheduledStart: apt.startsAt.toISOString(), ...(pref?.preferredLanguage ? { language: pref.preferredLanguage } : {}) },
        },
      });
    }
  }

  /** CM04: a patient who prefers SMS gets the reminder by SMS (the default SMS reminder template), in their language, once per appointment, with SMS consent. */
  private async queueSmsPreferred(
    tenantId: string,
    apt: { id: string; startsAt: Date; patient: { id: string; firstNameEn: string; lastNameEn: string; firstNameAr: string | null; lastNameAr: string | null }; clinic: { nameEn: string; nameAr: string | null; timezone: string | null } },
    phone: string,
    language: string | null,
    hours: number,
    marketTimezone: string,
  ): Promise<void> {
    const key = "appointment_reminder_24h";
    if (await this.prisma.outboundMessage.findFirst({ where: { tenantId, appointmentId: apt.id, templateKey: key, channel: MessageChannel.SMS }, select: { id: true } })) return;
    if (!(await this.consent.isGranted(tenantId, apt.patient.id, MessageChannel.SMS, MESSAGING_CONSENT_TRANSACTIONAL))) return;
    const tpl = await this.prisma.messageTemplate.findFirst({ where: { tenantId, key, channel: MessageChannel.SMS, active: true } });
    const arabic = language === "ar";
    const when = apt.startsAt.toLocaleString(arabic ? "ar-EG" : "en-EG", { timeZone: apt.clinic.timezone?.trim() || marketTimezone });
    const clinicName = arabic ? apt.clinic.nameAr || apt.clinic.nameEn : apt.clinic.nameEn;
    const name = (arabic && apt.patient.firstNameAr ? `${apt.patient.firstNameAr} ${apt.patient.lastNameAr ?? ""}` : `${apt.patient.firstNameEn} ${apt.patient.lastNameEn}`).trim();
    const template = (arabic ? tpl?.bodyAr : tpl?.bodyEn) || (arabic ? "تذكير: موعدكم {{time}} في {{clinic}}." : "Reminder: your appointment is on {{time}} at {{clinic}}.");
    const rendered = template.replace(/\{\{name\}\}/g, name).replace(/\{\{clinic\}\}/g, clinicName).replace(/\{\{time\}\}/g, when);
    const checkin = this.prearrival ? await this.prearrival.reminderUrl(tenantId, apt.id) : null;
    const body = appendCheckinLink(rendered, checkin, arabic ? "تسجيل الوصول قبل الحضور" : "Check in before you arrive");
    await this.prisma.outboundMessage.create({
      data: { tenantId, patientId: apt.patient.id, appointmentId: apt.id, channel: MessageChannel.SMS, templateKey: key, toPhone: phone, body, variablesJson: { name, clinic: clinicName, time: when }, status: "QUEUED", metadata: { hoursBefore: hours, scheduledStart: apt.startsAt.toISOString(), preferredChannel: "SMS", ...(language ? { language } : {}) } },
    });
  }
}