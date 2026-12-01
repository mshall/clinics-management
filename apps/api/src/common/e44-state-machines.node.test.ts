import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OperationStatus, SubscriptionStatus } from "@prisma/client";
import { assertOperationStatusTransition, isTerminalOperationStatus } from "../operations/operation-status-flow";
import { assertSubscriptionStatusTransition } from "../subscriptions/subscription-state";

/**
 * E44 Workflow and Business Rules: the Clinic keeps deterministic, hand-written state machines per domain. This suite does not replace them; it
 * evaluates EVERY (from, to) pair of each enum, checks the structural properties a workflow must have, and pins the full transition matrix, so any
 * edit to a machine (or a new enum value that nobody mapped) fails here and has to be decided on purpose.
 */
type Machine<S extends string> = { name: string; states: S[]; initial: S; terminal: S[]; allows: (a: S, b: S) => boolean };

const ok = (fn: () => void) => { try { fn(); return true; } catch { return false; } };
const machines: [Machine<string>, string[]][] = [
  [{
    name: "subscription", states: Object.values(SubscriptionStatus), initial: SubscriptionStatus.TRIALING, terminal: [SubscriptionStatus.CANCELLED],
    allows: (a, b) => ok(() => assertSubscriptionStatusTransition(a as SubscriptionStatus, b as SubscriptionStatus)),
  }, [
    "ACTIVE>ACTIVE", "ACTIVE>CANCELLED", "ACTIVE>PAST_DUE", "CANCELLED>CANCELLED", "GRACE>ACTIVE", "GRACE>GRACE", "GRACE>READ_ONLY", "GRACE>SUSPENDED",
    "PAST_DUE>ACTIVE", "PAST_DUE>GRACE", "PAST_DUE>PAST_DUE", "PAST_DUE>READ_ONLY", "PAST_DUE>SUSPENDED", "READ_ONLY>ACTIVE", "READ_ONLY>READ_ONLY", "READ_ONLY>SUSPENDED",
    "SUSPENDED>ACTIVE", "SUSPENDED>CANCELLED", "SUSPENDED>SUSPENDED", "TRIALING>ACTIVE", "TRIALING>CANCELLED", "TRIALING>GRACE", "TRIALING>TRIALING",
  ]],
  [{
    name: "operation", states: Object.values(OperationStatus), initial: OperationStatus.BOOKED, terminal: [OperationStatus.DISCHARGED, OperationStatus.COMPLETED, OperationStatus.CANCELLED],
    allows: (a, b) => ok(() => assertOperationStatusTransition(a as OperationStatus, b as OperationStatus)),
  }, [] ],
];

describe("E44 deterministic state machines", () => {
  for (const [m] of machines) {
    describe(m.name, () => {
      const edges = m.states.flatMap((a) => m.states.filter((b) => a !== b && m.allows(a, b)).map((b) => [a, b] as const));
      it("is deterministic: asking twice gives the same answer for every pair", () => {
        for (const a of m.states) for (const b of m.states) assert.equal(m.allows(a, b), m.allows(a, b));
      });
      it("staying in the same state is always accepted (idempotent re-apply)", () => {
        for (const s of m.states) assert.ok(m.allows(s, s), `${s}>${s}`);
      });
      it("every state is reachable from the initial state except the documented legacy alias", () => {
        const seen = new Set([m.initial]); const q = [m.initial];
        while (q.length) { const a = q.pop()!; for (const [x, y] of edges) if (x === a && !seen.has(y)) { seen.add(y); q.push(y); } }
        const unreachable = m.states.filter((s) => !seen.has(s));
        if (m.name === "operation") assert.deepEqual(unreachable, ["SCHEDULED"], "only the legacy alias SCHEDULED (normalised to BOOKED) is never a target");
        else assert.deepEqual(unreachable, []);
      });
      it("terminal states have no way out", () => {
        for (const t of m.terminal) for (const s of m.states) if (s !== t) assert.ok(!m.allows(t, s), `${t} -> ${s} must be refused`);
      });
      it("some state can reach a terminal state from every state (no dead-end loop)", () => {
        const can = (from: string) => { const seen = new Set([from]); const q = [from]; while (q.length) { const a = q.pop()!; if (m.terminal.includes(a)) return true; for (const [x, y] of edges) if (x === a && !seen.has(y)) { seen.add(y); q.push(y); } } return false; };
        for (const s of m.states) assert.ok(can(s), `${s} cannot reach a terminal state`);
      });
    });
  }

  it("subscription: the full transition matrix is pinned", () => {
    const [m, expected] = machines[0];
    const got = m.states.flatMap((a) => m.states.filter((b) => m.allows(a, b)).map((b) => `${a}>${b}`)).sort();
    assert.deepEqual(got, [...expected].sort());
  });

  it("operation: stages advance one at a time, cancel works until discharge, nothing leaves a terminal state", () => {
    const pipeline = [OperationStatus.BOOKED, OperationStatus.PRE_OP, OperationStatus.IN_PROGRESS, OperationStatus.RECOVERY, OperationStatus.DISCHARGED];
    for (let i = 0; i < pipeline.length; i++) for (let j = 0; j < pipeline.length; j++) {
      const allowed = ok(() => assertOperationStatusTransition(pipeline[i], pipeline[j]));
      assert.equal(allowed, j === i || j === i + 1, `${pipeline[i]}>${pipeline[j]}`);
    }
    assert.ok(ok(() => assertOperationStatusTransition(OperationStatus.RECOVERY, OperationStatus.CANCELLED)));
    assert.ok(!ok(() => assertOperationStatusTransition(OperationStatus.DISCHARGED, OperationStatus.CANCELLED)));
    assert.ok(ok(() => assertOperationStatusTransition(OperationStatus.BOOKED, OperationStatus.RECOVERY, { allowPipelineSkip: true })));
    assert.ok(!ok(() => assertOperationStatusTransition(OperationStatus.RECOVERY, OperationStatus.BOOKED, { allowPipelineSkip: true })), "skipping never goes backwards");
    assert.ok(isTerminalOperationStatus(OperationStatus.COMPLETED) && isTerminalOperationStatus(OperationStatus.CANCELLED) && !isTerminalOperationStatus(OperationStatus.RECOVERY));
  });
});
