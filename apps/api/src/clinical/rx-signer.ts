import { createRxSigner, type KmsLikeClient, type RxSigner } from "@kiorex/erx-core";

/**
 * eRx signer wiring (ADR-066, backlog P1-5). The flag `ERX_SIGNER` is `off` unless set; nothing in the sign-off flow calls this yet,
 * so with the default nothing changes: no signature, no key, no AWS call. `local-dev` is refused in production by the library.
 * `aws-kms` needs `ERX_SIGNER_KMS_KEY_ID` (an asymmetric ECC_NIST_P256 SIGN_VERIFY key a human created) and `@aws-sdk/client-kms`,
 * which is NOT a dependency of this project: it is imported only when the flag asks for it, and a missing package is a clear startup error.
 */
export async function awsKmsClient(region = process.env.AWS_REGION): Promise<KmsLikeClient> {
  const moduleName = "@aws-sdk/client-kms"; // computed so the build never requires the package while the flag is off
  let mod: { KMSClient: new (c: { region?: string }) => { send(cmd: unknown): Promise<Record<string, unknown>> }; SignCommand: new (i: Record<string, unknown>) => unknown; GetPublicKeyCommand: new (i: Record<string, unknown>) => unknown };
  try {
    mod = (await import(moduleName)) as typeof mod;
  } catch {
    throw new Error("ERX_SIGNER=aws-kms needs the package @aws-sdk/client-kms (not installed). Add it deliberately when the KMS key exists.");
  }
  const kms = new mod.KMSClient({ region });
  return {
    async signMessage(keyId, message) {
      const out = await kms.send(new mod.SignCommand({ KeyId: keyId, Message: message, MessageType: "RAW", SigningAlgorithm: "ECDSA_SHA_256" }));
      if (!(out.Signature instanceof Uint8Array)) throw new Error("KMS Sign returned no signature");
      return out.Signature;
    },
    async getPublicKeyDer(keyId) {
      const out = await kms.send(new mod.GetPublicKeyCommand({ KeyId: keyId }));
      if (!(out.PublicKey instanceof Uint8Array)) throw new Error("KMS GetPublicKey returned no key");
      return out.PublicKey;
    },
  };
}

/** Returns null while the flag is off (the default). */
export async function resolveRxSigner(env: NodeJS.ProcessEnv = process.env): Promise<RxSigner | null> {
  const mode = (env.ERX_SIGNER ?? "off").trim().toLowerCase();
  if (mode === "aws-kms") return createRxSigner(env, { kms: await awsKmsClient(env.AWS_REGION) });
  return createRxSigner(env);
}
