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

describe("startup check and registry with a Kiorly Pay-only configuration (close-e2e report, 4 Dec 2026)", async () => {
  const { providerEnvProblems, providerStatus } = await import("../../common/provider-env");
  const { PaymentGatewayRegistry } = await import("./payment-gateway.registry");
  const kp = { KIORLY_PROVIDER_MODE_PSP: "real", KIORLY_PAY_API_URL: "https://pay.example.test", KIORLY_PAY_PRODUCT_KEY: "ff_kiorly-clinic_test", KIORLY_PAY_PRODUCT_SECRET: "s".repeat(32), KIORLY_PAY_CALLBACK_SECRET: "c".repeat(32), KIORLY_PAY_SAAS_ORG_ID: "kiorly_saas" } as NodeJS.ProcessEnv;
  const legacy = { PSP_API_URL: "https://psp.example.test", PSP_API_KEY: "k", PSP_WEBHOOK_SECRET: "w" } as NodeJS.ProcessEnv;
  const psp = (env: NodeJS.ProcessEnv) => providerEnvProblems(env).filter((p) => p.startsWith("PSP"));
  const withEnv = <T>(env: NodeJS.ProcessEnv, f: () => T): T => { const saved = process.env; process.env = { ...env }; try { return f(); } finally { process.env = saved; } };

  it("a complete Kiorly Pay configuration starts without the legacy PSP_* settings", () => {
    assert.deepEqual(psp(kp), []);
    assert.equal(providerStatus(kp).find((r) => r.provider === "psp")!.vendor, "kiorly_pay");
    assert.equal(providerStatus(kp).find((r) => r.provider === "psp")!.ready, true);
  });
  it("a partial Kiorly Pay configuration is refused, naming what is missing (values never shown)", () => {
    const p = psp({ ...kp, KIORLY_PAY_CALLBACK_SECRET: "", KIORLY_PAY_SAAS_ORG_ID: "" });
    assert.deepEqual(p.sort(), ["PSP: KIORLY_PAY_CALLBACK_SECRET is required when mode is real", "PSP: KIORLY_PAY_SAAS_ORG_ID is required when mode is real"]);
    assert.ok(psp({ ...kp, KIORLY_PAY_API_URL: "ftp://pay.example.test" }).some((x) => x.includes("valid https URL")));
  });
  it("legacy only, nothing at all, and both: unchanged rules for the legacy PSP", () => {
    assert.deepEqual(psp({ KIORLY_PROVIDER_MODE_PSP: "real", ...legacy }), []);
    assert.ok(psp({ KIORLY_PROVIDER_MODE_PSP: "real" }).some((x) => x.includes("PSP_API_URL")), "no Kiorly Pay: the legacy PSP is required as before");
    assert.deepEqual(psp({ ...kp, ...legacy }), []);
    assert.ok(psp({ ...kp, PSP_API_URL: "https://psp.example.test" }).some((x) => x.includes("PSP_API_KEY")), "a half-set legacy PSP is still refused");
  });
  it("registry: Kiorly Pay-only has no legacy card gateway (paymob/fawry answer not available); with the legacy PSP set they exist", () => {
    withEnv(kp, () => { const r = new PaymentGatewayRegistry(); assert.equal(r.get("paymob"), null); assert.equal(r.get("fawry"), null); assert.ok(r.get("kiorly_pay")); assert.ok(r.get("instapay")); });
    withEnv({ ...kp, ...legacy }, () => { const r = new PaymentGatewayRegistry(); assert.ok(r.get("paymob")); assert.ok(r.get("fawry")); });
  });
});
