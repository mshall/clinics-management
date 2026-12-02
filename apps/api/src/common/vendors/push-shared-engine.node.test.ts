import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLINIC_PUSH_DATA_KEYS, PushSender } from "./push";

/** The Clinic push path now runs on the shared engine sender. Pins what a Clinic notification still sends and what the shared sender drops. */
const capture = () => { const calls: Array<{ url: string; body: any }> = []; const f = (async (url: string, init: RequestInit) => { calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined }); return new Response(JSON.stringify([{}]), { status: 200 }); }) as unknown as typeof fetch; return { calls, f }; };

describe("Clinic push on the shared engine sender", () => {
  it("Clinic data keys with safe values reach the provider; free text and unknown keys never do", async () => {
    const c = capture();
    await new PushSender({}, c.f).send({ token: "ExponentPushToken[x]", title: "T", body: "B", data: { alertKey: "hv_123", orderId: "o1", appointmentId: "a1", pushId: "p1", note: "patient has HIV", requestId: "free text with spaces", level: 2 } });
    const sent = c.calls[0].body[0].data;
    assert.deepEqual(Object.keys(sent).sort(), ["alertKey", "appointmentId", "orderId", "pushId"]);
    assert.ok(!JSON.stringify(c.calls[0].body).includes("HIV"));
  });
  it("every key the Clinic notifications use is on the allow-list", () => {
    for (const k of ["alertKey", "vitalsId", "requestId", "featureKey", "role", "pushId", "reportId"]) assert.ok((CLINIC_PUSH_DATA_KEYS as readonly string[]).includes(k), k);
  });
  it("without credentials FCM is refused exactly as before", async () => {
    assert.deepEqual(await new PushSender({}, capture().f).send({ token: "fcm-native-token", title: "T", body: "B" }), { ok: false, error: "PUSH_FCM_NOT_CONFIGURED" });
  });
});
