/**
 * CM04 follow-up on a real database: appointment reminders honour the patient's preferred language and channel only while clinic.patient_profile_v2 is
 * ON. OFF: the reminder is exactly today's (English WhatsApp, no language). ON: Arabic preference gives the Arabic body and carries the language for the
 * market's "<key>:ar" template; an SMS preference sends the SMS reminder instead of WhatsApp (with SMS consent), once.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { MessageChannel } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { MessagingConsentService } from "../patients/messaging-consent.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { AppointmentReminderScheduler } from "./appointment-reminder.scheduler";
import { MessagingService } from "./messaging.service";
import { resolveMarketTemplate } from "./whatsapp-market-config";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);
const HOURS = 24;

async function scheduler(off: boolean) {
  const flags = (await buildKit(prisma, off ? snapshotFor({ off: ["clinic.patient_profile_v2"] }) : snapshotFor({ gates: { "clinic.patient_profile_v2": true } }))).flags;
  const consent = new MessagingConsentService(p, new AuditService(p), {} as never);
  const s = new AppointmentReminderScheduler(p, new MessagingService(p, consent, {} as never), flags, consent);
  return async (tenantId: string) => {
    await (s as unknown as { scanTenant(t: string, h: number): Promise<void> }).scanTenant(tenantId, HOURS);
    // test isolation: take this organisation's reminders out of the queue at once, so a worker run by another test file never picks them up
    // (that worker would meet the organisation after this file deleted it)
    await prisma.outboundMessage.updateMany({ where: { tenantId, status: "QUEUED" }, data: { status: "SKIPPED" } });
  };
}

describe("CM04 reminders honour the preferred language and channel (flag-gated)", () => {
  let offW: World, onW: World;
  const setup = async (w: World, language: string | null, channel: string | null, firstNameAr: string | null = null) => {
    await prisma.tenant.update({ where: { id: w.tenantId }, data: { whatsAppRemindersEnabled: true } });
    const patient = await prisma.patient.create({ data: { tenantId: w.tenantId, mrn: `MRN-${Math.random().toString(36).slice(2, 8)}`, firstNameEn: "Sara", lastNameEn: "Ali", firstNameAr: firstNameAr, lastNameAr: firstNameAr ? "علي" : null, gender: "F", phone: `+2011${Math.floor(Math.random() * 1e8)}` } });
    await prisma.patientProfileDetails.create({ data: { tenantId: w.tenantId, patientId: patient.id, preferredLanguage: language, preferredChannel: channel } });
    const start = new Date(Date.now() + HOURS * 3600_000 + 10 * 60_000);
    const appt = await prisma.appointment.create({ data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: patient.id, clinicianId: w.clinician.row.id, startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), status: "CONFIRMED", feeAmount: 100 } });
    return { patient, appt };
  };
  const rows = (appointmentId: string) => prisma.outboundMessage.findMany({ where: { appointmentId } });
  before(async () => {
    await prisma.$connect();
    offW = await buildWorld(prisma, `${suffix}m0`);
    onW = await buildWorld(prisma, `${suffix}m1`);
  });
  after(async () => {
    for (const w of [offW, onW]) await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("flag OFF: an Arabic, SMS-preferring patient gets today's English WhatsApp reminder with no language", async () => {
    const { appt } = await setup(offW, "ar", "SMS", "سارة");
    await (await scheduler(true))(offW.tenantId);
    const r = await rows(appt.id);
    assert.equal(r.length, 1);
    assert.equal(r[0]!.channel, MessageChannel.WHATSAPP);
    assert.match(r[0]!.body, /reminder/i);
    assert.equal((r[0]!.metadata as Record<string, unknown>).language, undefined);
  });

  it("flag ON: Arabic preference gives the Arabic body and carries the language; SMS preference sends one SMS instead of WhatsApp", async () => {
    const ar = await setup(onW, "ar", "WHATSAPP", "سارة");
    const sms = await setup(onW, "en", "SMS");
    const scan = await scheduler(false);
    await scan(onW.tenantId);
    await scan(onW.tenantId);
    const a = await rows(ar.appt.id);
    assert.equal(a.length, 1);
    assert.equal(a[0]!.channel, MessageChannel.WHATSAPP);
    assert.match(a[0]!.body, /تذكير/);
    assert.match(a[0]!.body, /سارة/);
    assert.equal((a[0]!.metadata as Record<string, unknown>).language, "ar");
    const s = await rows(sms.appt.id);
    assert.deepEqual(s.map((x) => [x.channel, x.templateKey]), [[MessageChannel.SMS, "appointment_reminder_24h"]], "one SMS, no WhatsApp");
    assert.match(s[0]!.body, /Reminder/);
  });

  it("the market's '<key>:ar' template wins only when the language is given and the market defines it", () => {
    const cfg = { templates: { appointment_reminder_whatsapp: { name: "reminder_en", language: "en" }, "appointment_reminder_whatsapp:ar": { name: "reminder_ar", language: "ar" } } };
    assert.equal(resolveMarketTemplate(cfg, "appointment_reminder_whatsapp")?.name, "reminder_en");
    assert.equal(resolveMarketTemplate(cfg, "appointment_reminder_whatsapp", "ar")?.name, "reminder_ar");
    assert.equal(resolveMarketTemplate(cfg, "appointment_reminder_whatsapp", "en")?.name, "reminder_en");
    assert.equal(resolveMarketTemplate({ templates: { k: { name: "x", language: "en" } } }, "k", "ar")?.name, "x", "no Arabic template: the base one");
  });
});
