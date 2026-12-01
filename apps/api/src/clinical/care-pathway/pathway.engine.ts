// E21 Care Pathway: a pathway is a versioned set of steps with guards, due offsets and owners; an instance advances only when guards hold.
export interface Step { id: string; title: string; owner: "DOCTOR" | "NURSE" | "PATIENT" | "SYSTEM"; dueAfterHours: number; requires: string[]; optional?: boolean }
export interface Pathway { id: string; version: number; steps: Step[] }
export interface Instance { pathwayId: string; version: number; patientId: string; tenantId: string; startedAt: number; done: Record<string, number> }
export const start = (p: Pathway, patientId: string, tenantId: string, now: number): Instance => ({ pathwayId: p.id, version: p.version, patientId, tenantId, startedAt: now, done: {} });
export function validatePathway(p: Pathway): string[] {
  const errs: string[] = []; const ids = new Set(p.steps.map((s) => s.id));
  if (ids.size !== p.steps.length) errs.push("duplicate step id");
  for (const s of p.steps) for (const r of s.requires) if (!ids.has(r)) errs.push(`${s.id} requires unknown step ${r}`);
  const seen = new Set<string>(); const stack = new Set<string>();
  const visit = (id: string): boolean => { if (stack.has(id)) return true; if (seen.has(id)) return false; seen.add(id); stack.add(id); const s = p.steps.find((x) => x.id === id); if (!s) { stack.delete(id); return false; } const cyc = s.requires.some(visit); stack.delete(id); return cyc; };
  if (p.steps.some((s) => visit(s.id))) errs.push("cycle in step requirements");
  return errs;
}
export function complete(p: Pathway, i: Instance, stepId: string, now: number): Instance {
  const s = p.steps.find((x) => x.id === stepId); if (!s) throw new Error("unknown step");
  if (i.version !== p.version) throw new Error("instance runs another pathway version");
  if (i.done[stepId] !== undefined) throw new Error("step already completed");
  const missing = s.requires.filter((r) => i.done[r] === undefined); if (missing.length) throw new Error(`blocked by ${missing.join(", ")}`);
  return { ...i, done: { ...i.done, [stepId]: now } };
}
export const overdue = (p: Pathway, i: Instance, now: number): string[] => p.steps.filter((s) => i.done[s.id] === undefined && !s.optional && now > i.startedAt + s.dueAfterHours * 3_600_000).map((s) => s.id);
export const next = (p: Pathway, i: Instance): string[] => p.steps.filter((s) => i.done[s.id] === undefined && s.requires.every((r) => i.done[r] !== undefined)).map((s) => s.id);
