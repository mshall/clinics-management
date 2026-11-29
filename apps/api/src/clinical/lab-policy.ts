/**
 * L-P1-1 — restricted / controlled test policy. Pure rule over policy rows; the service loads the rows.
 * Fail-safe: a test that matches a BLOCK row is refused unless the same organisation holds an explicit ALLOW row that matches the same test.
 * The platform defaults are an engineering placeholder until founder decision D-L02 (Egypt rules) is answered.
 */
export type PolicyRow = {
  tenantId: string | null;
  matchKind: "LOINC" | "CODE" | "NAME";
  matchValue: string;
  classification: "RESTRICTED" | "CONTROLLED";
  effect: "BLOCK" | "ALLOW";
  reason: string;
  active: boolean;
};

export type PolicyTest = { loincNum?: string | null; code?: string | null; labTestCode?: string | null; nameEn: string; nameAr?: string | null };

export type PolicyHit = { test: PolicyTest; classification: "RESTRICTED" | "CONTROLLED"; reason: string; matchKind: PolicyRow["matchKind"] };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function rowMatches(row: PolicyRow, t: PolicyTest): boolean {
  const v = row.matchValue.trim().toLowerCase();
  if (!v) return false;
  if (row.matchKind === "LOINC") return (t.loincNum ?? "").trim().toLowerCase() === v;
  if (row.matchKind === "CODE") return [t.code, t.labTestCode].some((c) => (c ?? "").trim().toLowerCase() === v);
  // NAME: whole-word match on the English or Arabic name, case-insensitive; a multi-word value matches as a phrase.
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(v)}($|[^\\p{L}\\p{N}])`, "iu");
  return re.test(t.nameEn ?? "") || re.test(t.nameAr ?? "");
}

/** Tests the tenant may NOT order electronically. `rows` may mix platform defaults (tenantId null) and the tenant's own rows; other tenants' rows are ignored. */
export function blockedTests(tenantId: string, tests: PolicyTest[], rows: PolicyRow[]): PolicyHit[] {
  const mine = rows.filter((r) => r.active && (r.tenantId === null || r.tenantId === tenantId));
  const hits: PolicyHit[] = [];
  for (const t of tests) {
    const block = mine.find((r) => r.effect === "BLOCK" && rowMatches(r, t));
    if (!block) continue;
    const allowed = mine.some((r) => r.effect === "ALLOW" && r.tenantId === tenantId && rowMatches(r, t));
    if (!allowed) hits.push({ test: t, classification: block.classification, reason: block.reason, matchKind: block.matchKind });
  }
  return hits;
}
