/**
 * CM11 on a real database: flag OFF mints nothing and the staff route refuses; flag ON stores a hashed token,
 * the public page shows no national id, and the desk list shows the checklist. The visit is never cancelled.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { DateTime } from "luxon";
import { AuditService } from "../audit/audit.service";
import { buildKit, buildWorld, cleanup, snapshotFor, type World } from "../home-visits/hv-test-kit";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";
import { PrearrivalService } from "./prearrival.service";

const prisma = createPrismaClient();
const p = prisma as unknown as PrismaService;
const suffix = `${Date.now()}`.slice(-9);

describe("CM11 pre-arrival check-in", () => {
  let w: World;
  let on: PrearrivalService;
  let off: PrearrivalService;
  let appointmentId = "";
  before(async () => {
    await prisma.$connect();
    w = await buildWorld(prisma, `${suffix}pa`);
    const start = new Date(Date.now() + 26 * 3600_000);
    appointmentId = (await prisma.appointment.create({
      data: { tenantId: w.tenantId, clinicId: w.clinicId, patientId: w.patient.id, clinicianId: w.clinician.row.id, startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), status: "CONFIRMED" },
    })).id;
    on = new PrearrivalService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ gates: { "clinic.prearrival_checkin": true }, off: ["clinic.digital_forms"] }))).flags);
    off = new PrearrivalService(p, new AuditService(p), (await buildKit(prisma, snapshotFor({ off: ["clinic.prearrival_checkin"] }))).flags);
  });
  after(async () => {
    await cleanup(prisma, w.tenantId);
    await prisma.$disconnect();
  });

  it("flag OFF does not mint a link and the staff route refuses; the appointment stays confirmed", async () => {
    assert.equal(await off.reminderUrl(w.tenantId, appointmentId), null);
    assert.equal(await off.reminderBody(w.tenantId, appointmentId, "Reminder text", "en"), "Reminder text");
    assert.equal(await prisma.appointmentPrearrival.count({ where: { appointmentId } }), 0);
    const date = new Date(Date.now() + 26 * 3600_000).toISOString().slice(0, 10);
    assert.equal(await off.desk(w.tenantId, w.admin.jwt, w.clinicId, date).then(() => "OK", (e) => e.response?.code), "FEATURE_DISABLED");
    assert.equal((await prisma.appointment.findUnique({ where: { id: appointmentId } }))?.status, "CONFIRMED");
  });

  it("flag ON: secret link, checklist, desk sees it, and a second reminder reuses the same link", async () => {
    const url = await on.reminderUrl(w.tenantId, appointmentId);
    assert.ok(url?.includes("/check-in/"));
    const token = url!.split("/check-in/")[1]!;
    const row = await prisma.appointmentPrearrival.findUniqueOrThrow({ where: { appointmentId } });
    assert.equal(row.tokenHash.includes(token), false);
    assert.equal(row.tokenCiphertext.includes(token), false);
    const view = await on.publicView(token);
    assert.equal(view.givenName, "Test");
    assert.equal("nationalId" in view, false);
    assert.equal(view.steps.details, false);
    assert.equal(await on.publicAct(token, "consent", "A").then(() => "OK", (e) => e.response?.code), "SIGNER_NAME_REQUIRED");
    const signed = await on.publicAct(token, "consent", "Test Patient");
    assert.equal(signed.steps.consent, true);
    const confirmed = await on.publicAct(token, "details");
    assert.equal(confirmed.steps.details, true);
    assert.equal(confirmed.steps.formsDone, true);
    const way = await on.publicAct(token, "on_my_way");
    assert.equal(way.steps.onMyWay, true);
    const again = await on.reminderUrl(w.tenantId, appointmentId);
    assert.equal(again, url);
    assert.equal(await on.reminderBody(w.tenantId, appointmentId, "Reminder text", "en"), `Reminder text\nCheck in before you arrive: ${url}`);
    assert.equal(await on.reminderBody(w.tenantId, appointmentId, "تذكير", "ar"), `تذكير\nتسجيل الوصول قبل الحضور: ${url}`);
    const startsAt = (await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).startsAt;
    const date = DateTime.fromJSDate(startsAt, { zone: "Africa/Cairo" }).toISODate()!;
    const desk = await on.desk(w.tenantId, w.admin.jwt, w.clinicId, date);
    assert.equal(desk.items.length, 1);
    assert.equal(desk.items[0]!.ready, true);
    assert.equal(desk.items[0]!.steps.onMyWay, true);
    assert.equal(await on.publicView("not-a-real-token-value-here").then(() => "OK", (e) => e.status ?? e.getStatus?.()), 404);
  });
});
