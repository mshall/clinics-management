import { decryptJson, encryptJson } from "../common/pii-crypto";
import type { VisitAddress } from "./visit-address";

/**
 * HVPRV01 — AES-256-GCM encryption of the home address at rest (HomeVisit.addressCiphertext, SlotHold.visitAddressCiphertext).
 * The cipher lives in common/pii-crypto (same key, salt and format); the AAD here is the tenant id alone, exactly as before.
 */
export function encryptVisitAddress(address: VisitAddress, tenantId: string): string {
  return encryptJson(address, tenantId);
}

export function decryptVisitAddress(payload: string | null | undefined, tenantId: string): VisitAddress | null {
  return decryptJson<VisitAddress>(payload, tenantId);
}
