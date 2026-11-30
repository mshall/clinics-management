import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadRegistrationKeyring, newQueueRef, tryLoadRegistrationKeyring } from "./identity-config";

describe("registration link keyring", () => {
  it("has a development default only outside production", () => {
    const k = loadRegistrationKeyring({ NODE_ENV: "development" } as NodeJS.ProcessEnv);
    assert.equal(k.signing.kid, "dev1");
    assert.throws(() => loadRegistrationKeyring({ NODE_ENV: "production" } as NodeJS.ProcessEnv), /required in production/);
  });
  it("first key signs, all keys verify, revoked kids never sign", () => {
    const env = { NODE_ENV: "production", PATIENT_REG_LINK_KEYS: JSON.stringify([{ kid: "k2", secret: "x".repeat(32) }, { kid: "k1", secret: "y".repeat(32) }]) } as NodeJS.ProcessEnv;
    const k = loadRegistrationKeyring(env);
    assert.equal(k.signing.kid, "k2");
    assert.deepEqual(k.verifying.map((x) => x.kid), ["k2", "k1"]);
    assert.equal(loadRegistrationKeyring({ ...env, PATIENT_REG_LINK_REVOKED_KIDS: "k2" }).signing.kid, "k1");
    assert.throws(() => loadRegistrationKeyring({ ...env, PATIENT_REG_LINK_REVOKED_KIDS: "k1,k2" }), /revoked/);
  });
  it("rejects bad rings", () => {
    for (const bad of ["not json", "[]", JSON.stringify([{ kid: "a", secret: "short" }]), JSON.stringify([{ kid: "a", secret: "x".repeat(20) }, { kid: "a", secret: "y".repeat(20) }])]) {
      assert.throws(() => loadRegistrationKeyring({ NODE_ENV: "production", PATIENT_REG_LINK_KEYS: bad } as NodeJS.ProcessEnv), bad);
    }
  });
  it("never throws at boot: production without a key (or with a bad one) is a null keyring, outside production the dev key stays", () => {
    const missing = tryLoadRegistrationKeyring({ NODE_ENV: "production" } as NodeJS.ProcessEnv);
    assert.deepEqual(missing, { keyring: null, problem: "MISSING" });
    const bad = tryLoadRegistrationKeyring({ NODE_ENV: "production", PATIENT_REG_LINK_KEYS: "not json" } as NodeJS.ProcessEnv);
    assert.deepEqual(bad, { keyring: null, problem: "INVALID" });
    assert.equal(JSON.stringify(bad).includes("not json"), false, "no values in the result");
    const dev = tryLoadRegistrationKeyring({ NODE_ENV: "development" } as NodeJS.ProcessEnv);
    assert.equal(dev.keyring?.signing.kid, "dev1");
    const ok = tryLoadRegistrationKeyring({ NODE_ENV: "production", PATIENT_REG_LINK_KEYS: JSON.stringify([{ kid: "k1", secret: "z".repeat(20) }]) } as NodeJS.ProcessEnv);
    assert.equal(ok.keyring?.signing.kid, "k1");
  });
  it("queue refs are 6 unambiguous characters", () => {
    for (let i = 0; i < 200; i += 1) assert.match(newQueueRef(), /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  });
});
