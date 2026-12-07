import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { queueDisplayLanes, type QueueDisplayRow } from "./queue-display";

const row = (over: Partial<QueueDisplayRow> & Pick<QueueDisplayRow, "ticketNumber" | "queueStage">): QueueDisplayRow => ({
  clinicianName: "Dr Nada",
  roomLabel: "1",
  waitMinutes: 10,
  calledAt: null,
  ...over,
});

describe("CM12 queue display lanes", () => {
  it("returns nothing when there are no public tickets", () => {
    assert.deepEqual(queueDisplayLanes([]), []);
    assert.deepEqual(queueDisplayLanes([row({ ticketNumber: null, queueStage: "WAITING" })]), []);
    assert.deepEqual(queueDisplayLanes([row({ ticketNumber: 4, queueStage: "IN_EXAM" })]), []);
  });

  it("groups by clinician and room, tickets only, and estimates wait from waiting timestamps", () => {
    const lanes = queueDisplayLanes([
      row({ ticketNumber: 3, queueStage: "WAITING", waitMinutes: 10, clinicianName: "Dr Nada", roomLabel: "1" }),
      row({ ticketNumber: 7, queueStage: "WAITING", waitMinutes: 20, clinicianName: "Dr Nada", roomLabel: "1" }),
      row({ ticketNumber: 5, queueStage: "CALLED", calledAt: "2026-12-07T09:00:00.000Z", clinicianName: "Dr Nada", roomLabel: "1" }),
      row({ ticketNumber: 2, queueStage: "CALLED", calledAt: "2026-12-07T09:05:00.000Z", clinicianName: "Dr Nada", roomLabel: "1" }),
      row({ ticketNumber: 9, queueStage: "WAITING", waitMinutes: 4, clinicianName: "Dr Omar", roomLabel: null }),
      row({ ticketNumber: 8, queueStage: "IN_EXAM", clinicianName: "Dr Nada", roomLabel: "2" }),
    ]);
    assert.deepEqual(lanes, [
      { clinicianName: "Dr Nada", roomLabel: "1", nowServing: 2, waitingTickets: [3, 7], estimatedWaitMinutes: 15 },
      { clinicianName: "Dr Omar", roomLabel: null, nowServing: null, waitingTickets: [9], estimatedWaitMinutes: 4 },
    ]);
    assert.equal(JSON.stringify(lanes).includes("patient"), false);
  });
});
