// E02 Authorization: one policy decision contract (RBAC + attribute conditions), default-deny, tenant-isolated, explainable.
// Reference engine and test oracle for product adapters. No I/O. A product maps its roles/permissions into Policy objects.
export interface Subject { id: string; tenantId: string; roles: string[]; attrs: Record<string, string | number | boolean> }
export interface Resource { type: string; tenantId: string; ownerId?: string; branchId?: string; attrs?: Record<string, string | number | boolean> }
export type Condition = "SAME_TENANT" | "OWNER" | "SAME_BRANCH" | "NOT_SELF";
export interface Policy { id: string; effect: "ALLOW" | "DENY"; roles: string[]; actions: string[]; resourceTypes: string[]; conditions: Condition[] }
export interface Decision { allowed: boolean; reason: string; policyId?: string }
const test = (c: Condition, s: Subject, r: Resource): boolean => {
  if (c === "SAME_TENANT") return s.tenantId === r.tenantId;
  if (c === "OWNER") return r.ownerId !== undefined && r.ownerId === s.id;
  if (c === "SAME_BRANCH") return r.branchId !== undefined && s.attrs.branchId === r.branchId;
  return r.ownerId !== s.id; // NOT_SELF: maker-checker, nobody approves their own work
};
const matches = (p: Policy, s: Subject, action: string, r: Resource) =>
  p.roles.some((x) => x === "*" || s.roles.includes(x)) && p.actions.some((a) => a === "*" || a === action) &&
  p.resourceTypes.some((t) => t === "*" || t === r.type) && p.conditions.every((c) => test(c, s, r));
/** Cross-tenant access is denied before any policy is read; an explicit DENY beats any ALLOW; no match means deny. */
export function decide(policies: Policy[], s: Subject, action: string, r: Resource): Decision {
  if (s.tenantId !== r.tenantId) return { allowed: false, reason: "cross-tenant access is never allowed" };
  const hits = policies.filter((p) => matches(p, s, action, r));
  const deny = hits.find((p) => p.effect === "DENY"); if (deny) return { allowed: false, reason: "explicit deny", policyId: deny.id };
  const allow = hits.find((p) => p.effect === "ALLOW"); if (allow) return { allowed: true, reason: "allowed", policyId: allow.id };
  return { allowed: false, reason: "default deny: no policy matched" };
}
