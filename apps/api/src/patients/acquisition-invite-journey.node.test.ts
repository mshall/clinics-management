/**
 * Synthetic fixture journey: permission → authorize → mint/queue → fixture-dispatch.
 * Fake providers only; live MessagingHub / patient invitations stay disabled.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSendBlocked, canMintClaim, nextInviteState } from "./acquisition-invite";
import {
  assertLiveDispatchDisabled,
  buildInviteDispatchFixture,
  recordFixtureDispatch,
} from "./acquisition-invite-messaging";

describe("acquisition synthetic fixture journey (MessagingHub fake path)", () => {
  it("walks permission → authorize → queued → fixture-dispatch without live send", async () => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 86_400_000);
    let state = nextInviteState("PERMISSION_PENDING", "REQUEST", now, expiresAt);
    assert.equal(state, "PERMISSION_PENDING");
    state = nextInviteState(state, "AUTHORIZE", now, expiresAt);
    assert.equal(state, "AUTHORIZED");
    assert.equal(canMintClaim(state), true);

    // Mint is represented by moving to QUEUED with a jti (claim mint tested elsewhere).
    state = "QUEUED";
    const jti = "acq_synth_journey_1";
    const fixture = buildInviteDispatchFixture({ jti, locale: "ar", channel: "WHATSAPP" });
    assert.equal(fixture.templateId, "marketplace_acquisition_invite_v1");
    assert.equal(typeof fixture.jtiHash, "string");
    assert.equal(fixture.jtiHash.length, 64);

    const writes: string[] = [];
    await recordFixtureDispatch(
      {
        auditLog: {
          create: async ({ data }) => {
            writes.push(String(data.action));
            return data;
          },
        },
      },
      { tenantId: "t_synth", patientId: "p_synth", inviteId: "inv_synth", fixture },
    );
    assert.deepEqual(writes, ["marketplace.acquisition.fixture_dispatch"]);

    assert.throws(() => assertLiveDispatchDisabled(), (e: Error & { code?: string }) => e.code === "INVITE_SEND_DISABLED");
    assert.throws(() => assertSendBlocked(), (e: Error & { code?: string }) => e.code === "INVITE_SEND_DISABLED");
  });

  it("refuses mint/dispatch transitions after cancel or expiry", () => {
    const now = new Date();
    const past = new Date(now.getTime() - 1000);
    assert.equal(nextInviteState("AUTHORIZED", "CANCEL", now, new Date(now.getTime() + 1000)), "CANCELLED");
    assert.equal(nextInviteState("QUEUED", "REQUEST", now, past), "EXPIRED");
    assert.equal(canMintClaim("CANCELLED"), false);
    assert.equal(canMintClaim("EXPIRED"), false);
  });
});
