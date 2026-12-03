import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kiorlyPayConfig } from "./kiorly-pay.gateway";

/** WS5 configuration defaults: real mode needs URL + key + secret; renewals through Kiorly Pay saved methods are OFF in real mode unless KIORLY_PAY_TOKEN_CHARGE=true (WS2: SIMULATED only until a provider token charge is SANDBOX_VERIFIED); the SaaS merchant org is never guessed. */
describe("Kiorly Pay gateway configuration", () => {
  const withPsp = <T>(mode: string, f: () => T): T => { const prev = process.env.KIORLY_PROVIDER_MODE_PSP; process.env.KIORLY_PROVIDER_MODE_PSP = mode; try { return f(); } finally { if (prev === undefined) delete process.env.KIORLY_PROVIDER_MODE_PSP; else process.env.KIORLY_PROVIDER_MODE_PSP = prev; } };
  const real = { KIORLY_PAY_API_URL: "https://pay.example.test", KIORLY_PAY_PRODUCT_KEY: "ff_kiorly-clinic_test", KIORLY_PAY_PRODUCT_SECRET: "x".repeat(32) } as NodeJS.ProcessEnv;

  it("real mode only with URL, key and secret and PSP mode real", () => withPsp("real", () => {
    assert.equal(kiorlyPayConfig(real).mode, "real");
    assert.equal(kiorlyPayConfig({ ...real, KIORLY_PAY_PRODUCT_KEY: "" }).mode, "mock", "no guessed product key");
    assert.equal(kiorlyPayConfig({ ...real, KIORLY_PAY_PRODUCT_SECRET: "" }).mode, "mock");
  }));
  it("PSP mode mock keeps the offline mock even with every setting present", () => withPsp("mock", () => assert.equal(kiorlyPayConfig(real).mode, "mock")));
  it("real mode: token-charge renewals OFF by default, ON only when set; no SaaS org and no callback secret are invented", () => withPsp("real", () => {
    const c = kiorlyPayConfig(real);
    assert.equal(c.tokenCharge, false); assert.equal(c.saasOrgId, ""); assert.deepEqual(c.callbackSecrets, []);
    assert.equal(kiorlyPayConfig({ ...real, KIORLY_PAY_TOKEN_CHARGE: "true", KIORLY_PAY_SAAS_ORG_ID: "kiorly_saas" }).tokenCharge, true);
    assert.equal(kiorlyPayConfig({ ...real, KIORLY_PAY_SAAS_ORG_ID: "kiorly_saas" }).saasOrgId, "kiorly_saas");
  }));
  it("current and previous callback secrets are both accepted during a rotation", () => withPsp("real", () => {
    assert.deepEqual(kiorlyPayConfig({ ...real, KIORLY_PAY_CALLBACK_SECRET: "new", KIORLY_PAY_CALLBACK_SECRET_PREVIOUS: "old" }).callbackSecrets, ["new", "old"]);
  }));
});
