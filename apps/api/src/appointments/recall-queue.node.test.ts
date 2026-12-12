import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildRecallQueue, type FollowUpItem } from "./recall-queue";

const now = new Date("2026-12-14T10:00:00Z");
const base: FollowUpItem = { id: "a", patientId: "p", approvedByClinicianId: "dr", dueOn: new Date("2026-12-10T00:00:00Z"), urgency: "ROUTINE", status: "OPEN", contactAllowed: true };

describe("V5 Clinic recall queue (§20)", () => {
  it("queues only clinician-approved, open, due follow-ups", () => {
    const { queue, skipped } = buildRecallQueue([
      base,
      { ...base, id: "unapproved", approvedByClinicianId: null },
      { ...base, id: "nodate", dueOn: null },
      { ...base, id: "booked", status: "BOOKED" },
      { ...base, id: "future", dueOn: new Date("2026-12-20T00:00:00Z") },
    ], now);
    assert.deepEqual(queue.map((q) => q.id), ["a"]);
    assert.deepEqual(Object.fromEntries(skipped.map((s) => [s.id, s.reason])), { unapproved: "NOT_APPROVED", nodate: "NO_DUE_DATE", booked: "NOT_OPEN", future: "NOT_DUE_YET" });
  });

  it("never contacts a patient who opted out, and treats unknown preference as not allowed", () => {
    const { queue, skipped } = buildRecallQueue([{ ...base, id: "no", contactAllowed: false }, { ...base, id: "unk", contactAllowed: null }], now);
    assert.equal(queue.length, 0);
    assert.deepEqual(skipped.map((s) => s.reason).sort(), ["CONTACT_NOT_ALLOWED", "CONTACT_PREFERENCE_UNKNOWN"]);
  });

  it("orders by clinician urgency first, then days overdue, and never raises urgency", () => {
    const { queue } = buildRecallQueue([
      { ...base, id: "old-routine", dueOn: new Date("2026-11-01T00:00:00Z") },
      { ...base, id: "new-urgent", urgency: "URGENT", dueOn: new Date("2026-12-13T00:00:00Z") },
      { ...base, id: "soon", urgency: "SOON" },
    ], now);
    assert.deepEqual(queue.map((q) => q.id), ["new-urgent", "soon", "old-routine"]);
    assert.equal(queue.find((q) => q.id === "old-routine")?.urgency, "ROUTINE");
  });

  it("holds back recent attempts and escalates repeated ones to a person", () => {
    const { queue, skipped } = buildRecallQueue([
      { ...base, id: "recent", lastAttemptAt: new Date("2026-12-14T00:00:00Z") },
      { ...base, id: "many", attempts: 3, lastAttemptAt: new Date("2026-12-10T00:00:00Z") },
    ], now);
    assert.deepEqual(skipped, [{ id: "recent", reason: "RECENTLY_ATTEMPTED" }]);
    assert.equal(queue[0].nextAction, "ESCALATE_TO_COORDINATOR");
  });
});
