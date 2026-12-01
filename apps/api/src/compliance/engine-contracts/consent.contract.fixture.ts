// E19 Consent and Data Sharing: purpose-bound, expiring, revocable consent with a decision function and an append-only ledger.
// Rule: absent consent = deny. Revocation takes effect immediately and is never rewritten; emergency access is a separate, audited path.
export interface Grant { id: string; tenantId: string; patientId: string; granteeId: string; purpose: string; scopes: string[]; grantedAt: number; expiresAt?: number }
export type LedgerEvent = { kind: "GRANTED"; grant: Grant } | { kind: "REVOKED"; grantId: string; at: number; by: string };
export class ConsentLedger {
  private events: LedgerEvent[] = [];
  grant(g: Grant): void { if (this.events.some((e) => e.kind === "GRANTED" && e.grant.id === g.id)) throw new Error("grant id already used"); this.events.push({ kind: "GRANTED", grant: g }); }
  revoke(grantId: string, at: number, by: string): void { this.events.push({ kind: "REVOKED", grantId, at, by }); }
  history(): readonly LedgerEvent[] { return this.events; }
  private revokedAt(id: string): number | undefined { const r = this.events.find((e) => e.kind === "REVOKED" && e.grantId === id); return r && r.kind === "REVOKED" ? r.at : undefined; }
  check(q: { tenantId: string; patientId: string; granteeId: string; purpose: string; scope: string; now: number }): { allowed: boolean; reason: string; grantId?: string } {
    for (const e of this.events) {
      if (e.kind !== "GRANTED") continue; const g = e.grant;
      if (g.tenantId !== q.tenantId || g.patientId !== q.patientId || g.granteeId !== q.granteeId || g.purpose !== q.purpose || !g.scopes.includes(q.scope)) continue;
      if (g.expiresAt !== undefined && q.now >= g.expiresAt) continue;
      const r = this.revokedAt(g.id); if (r !== undefined && q.now >= r) continue;
      if (q.now < g.grantedAt) continue;
      return { allowed: true, reason: "consent active", grantId: g.id };
    }
    return { allowed: false, reason: "no active consent for this grantee, purpose and scope" };
  }
}
