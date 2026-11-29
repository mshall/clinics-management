import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signRxStatement, verifyRxJws, sha256Hex } from "@kiorex/erx-core";
import { resolveRxSigner } from "./rx-signer";

describe("eRx signer flag (ADR-066)", () => {
  it("is off by default: no signer, no AWS import", async () => {
    assert.equal(await resolveRxSigner({}), null);
    assert.equal(await resolveRxSigner({ ERX_SIGNER: "off" }), null);
    assert.equal(await resolveRxSigner({ ERX_SIGNER: "something-else" }), null);
  });
  it("aws-kms without the SDK or a key id fails with a clear error and creates nothing", async () => {
    await assert.rejects(() => resolveRxSigner({ ERX_SIGNER: "aws-kms", ERX_SIGNER_KMS_KEY_ID: "alias/x" }), /client-kms|KMS/);
  });
  it("local-dev signs a snapshot digest and the dev key is refused as production", async () => {
    const s = (await resolveRxSigner({ ERX_SIGNER: "local-dev", NODE_ENV: "test" }))!;
    const jws = await signRxStatement(s, { v: 1, rxId: "enc_1", version: 1, issuer: "clinic_1", digestSha256: sha256Hex("x"), signedAt: "2026-11-30T00:00:00.000Z" });
    const jwks = { keys: [await s.publicJwk()] };
    assert.equal(verifyRxJws(jws, jwks).valid, false);
    assert.equal(verifyRxJws(jws, jwks, { allowDevKeys: true }).valid, true);
    await assert.rejects(() => resolveRxSigner({ ERX_SIGNER: "local-dev", NODE_ENV: "production" }));
  });
});
