import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import {
  assertLiveDispatchDisabled,
  buildInviteDispatchFixture,
  recordFixtureDispatch,
} from "./acquisition-invite-messaging";

describe("acquisition invite MessagingHub fixture helpers", () => {
  it("buildInviteDispatchFixture returns PHI-free template payload with jtiHash only", () => {
    const jti = "acq_tenant1_abc";
    const fixture = buildInviteDispatchFixture({ jti, locale: "en", channel: "SMS" });
    assert.equal(fixture.channel, "SMS");
    assert.equal(fixture.templateId, "marketplace_acquisition_invite_v1");
    assert.equal(fixture.locale, "en");
    assert.equal(fixture.jtiHash, createHash("sha256").update(jti).digest("hex"));
    assert.equal("jti" in fixture, false);
    assert.equal("token" in fixture, false);
    assert.equal("phone" in fixture, false);
    assert.equal("activationToken" in fixture, false);
    assert.doesNotMatch(JSON.stringify(fixture), /kxpa1|acq_tenant1|\+20|phone/i);
  });

  it("assertLiveDispatchDisabled throws INVITE_SEND_DISABLED", () => {
    assert.throws(
      () => assertLiveDispatchDisabled(),
      (e: Error & { code?: string }) => e.code === "INVITE_SEND_DISABLED",
    );
  });

  it("recordFixtureDispatch writes marketplace.acquisition.fixture_dispatch audit", async () => {
    const writes: Array<{ action: string; metadata: Record<string, unknown> }> = [];
    await recordFixtureDispatch(
      {
        auditLog: {
          create: async ({ data }) => {
            writes.push({ action: String(data.action), metadata: data.metadata as Record<string, unknown> });
            return data;
          },
        },
      },
      {
        tenantId: "t1",
        patientId: "p1",
        inviteId: "inv1",
        fixture: buildInviteDispatchFixture({ jti: "jti_1" }),
      },
    );
    assert.equal(writes.length, 1);
    assert.equal(writes[0].action, "marketplace.acquisition.fixture_dispatch");
    assert.equal(writes[0].metadata.inviteId, "inv1");
    assert.equal(typeof writes[0].metadata.jtiHash, "string");
    assert.equal("activationToken" in writes[0].metadata, false);
    assert.equal("phone" in writes[0].metadata, false);
    assert.equal("token" in writes[0].metadata, false);
  });

  it("rejects missing jti before any payload is built", () => {
    assert.throws(
      () => buildInviteDispatchFixture({ jti: "" }),
      (e: Error & { code?: string }) => e.code === "INVITE_MISSING_JTI",
    );
  });
});
