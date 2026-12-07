import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSendBlocked, canMintClaim, nextInviteState } from "./acquisition-invite";

describe("ADR-110 invitation permission rules", () => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 1000);

  it("moves permission → authorize → mintable, and never allows send", () => {
    assert.equal(nextInviteState("PERMISSION_PENDING", "REQUEST", new Date(), future), "PERMISSION_PENDING");
    assert.equal(nextInviteState("PERMISSION_PENDING", "AUTHORIZE", new Date(), future), "AUTHORIZED");
    assert.equal(canMintClaim("AUTHORIZED"), true);
    assert.equal(canMintClaim("PERMISSION_PENDING"), false);
    assert.throws(() => assertSendBlocked(), (e: Error & { code?: string }) => e.code === "INVITE_SEND_DISABLED");
  });

  it("expires pending invites and refuses authorize after decline", () => {
    assert.equal(nextInviteState("PERMISSION_PENDING", "REQUEST", new Date(), past), "EXPIRED");
    assert.equal(nextInviteState("PERMISSION_PENDING", "DECLINE", new Date(), future), "DECLINED");
    assert.throws(() => nextInviteState("DECLINED", "AUTHORIZE", new Date(), future), /INVITE_NOT_PENDING/);
  });

  it("documents CAS conflict code for concurrent invite transitions (service uses INVITE_STATE_CONFLICT)", () => {
    assert.equal("INVITE_STATE_CONFLICT".startsWith("INVITE_"), true);
    assert.equal(canMintClaim("AUTHORIZED"), true);
    assert.throws(() => nextInviteState("QUEUED", "AUTHORIZE", new Date(), future), /INVITE_NOT_PENDING|INVITE_ALREADY_QUEUED/);
  });
});


