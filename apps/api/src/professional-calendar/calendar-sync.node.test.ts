import assert from "node:assert/strict";
import { test } from "node:test";
import { AppointmentStatus } from "@prisma/client";
import { calendarSyncConfig, CalendarSyncService } from "./calendar-sync.service";

const at = (s: string) => new Date(s);
const row = (id: string, o: Record<string, unknown> = {}) => ({ id, tenantId: "t1", clinicianId: "doc1", startsAt: at("2027-01-05T09:00:00Z"), endsAt: null, status: AppointmentStatus.SCHEDULED, updatedAt: at("2027-01-01T00:00:00Z"), ...o });

function setup(rows: ReturnType<typeof row>[], answer: (path: string, body: any) => number) {
  const calls: Array<{ path: string; body: any }> = [];
  const prisma = {
    appointment: {
      findMany: async ({ where }: any) => {
        const [gt, tie] = where.OR;
        return rows.filter((r) => r.updatedAt > gt.updatedAt.gt || (r.updatedAt.getTime() === tie.updatedAt.getTime() && r.id > tie.id.gt));
      },
    },
  };
  const svc = new CalendarSyncService(prisma as never);
  svc.config = { url: "https://kx.test", productKey: "ff_kiorly-clinic_dev", secret: "s", orgs: ["t1"] };
  svc.http = async (url, init) => {
    const path = url.replace("https://kx.test/api/v1/professional/product", "");
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    return { status: answer(path, body) };
  };
  return { svc, calls };
}

test("off unless the address, key, secret and organisations are all set", () => {
  const env = { KIOREX_PRO_CALENDAR_URL: "https://kx.test/", KIOREX_PRO_CALENDAR_PRODUCT_KEY: "k", KIOREX_PRO_CALENDAR_SECRET: "s" } as NodeJS.ProcessEnv;
  assert.equal(calendarSyncConfig(env), null);
  assert.deepEqual(calendarSyncConfig({ ...env, KIOREX_PRO_CALENDAR_ORGS: "t1, t2" })?.orgs, ["t1", "t2"]);
});

test("sends ids and times only; a cancellation frees the time; an unchanged row is not sent twice", async () => {
  const { svc, calls } = setup([row("a1"), row("a2", { status: AppointmentStatus.CANCELLED })], () => 200);
  assert.deepEqual(await svc.tick(at("2027-01-01T00:00:10Z")), { sent: 2, complete: true });
  assert.deepEqual(calls[0], { path: "/records", body: { orgRef: "t1", reference: "a1", source: "CLINIC", practitionerRef: "doc1", category: "APPOINTMENT", startsAt: "2027-01-05T09:00:00.000Z", endsAt: "2027-01-05T09:30:00.000Z" } });
  assert.equal(calls[1].path, "/holds/cancel");
  assert.deepEqual(await svc.tick(at("2027-01-01T00:00:20Z")), { sent: 0, complete: true });
});

test("an outage keeps the row for the next pass", async () => {
  let up = false;
  const { svc } = setup([row("a1"), row("a2")], () => (up ? 200 : 503));
  assert.deepEqual(await svc.tick(), { sent: 0, complete: false });
  up = true;
  assert.deepEqual(await svc.tick(), { sent: 2, complete: true });
});

test("an unlinked clinician frees any earlier time; a refused row does not block the rest", async () => {
  const { svc, calls } = setup([row("a1"), row("a2")], (path, body) => (path === "/records" ? (body.reference === "a1" ? 404 : 422) : 200));
  assert.deepEqual(await svc.tick(), { sent: 2, complete: true });
  assert.deepEqual(calls.map((c) => `${c.path} ${c.body.reference}`), ["/records a1", "/holds/cancel a1", "/records a2"]);
});

test("a deleted appointment frees its time, only for listed organisations", async () => {
  const { svc, calls } = setup([], () => 200);
  svc.removed("t1", "gone");
  svc.removed("other", "x");
  assert.deepEqual(await svc.tick(), { sent: 1, complete: true });
  assert.deepEqual(calls, [{ path: "/holds/cancel", body: { orgRef: "t1", reference: "gone", source: "CLINIC" } }]);
});
