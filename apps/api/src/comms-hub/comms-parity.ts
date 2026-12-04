import type { PrismaClient } from "@prisma/client";
import { purposeForTemplate } from "./comms-hub.mapping";

/**
 * CM02 (founder-approved, HIGH risk): SHADOW parity report per message family, before any family moves to the MessagingHub (ADR-101).
 * Reads only. For every legacy outbound message in the window it compares what the legacy sender did with the hub's dry-run decision that SHADOW mode
 * stored on the row (`metadata.commsShadow`, written by CommsHubService.shadow). Nothing is switched here: a family is reported PARITY_HOLDS only when
 * every routable message was shadowed, none differed, and the sample is large enough; the switch to PRIMARY stays a founder decision per family.
 * Counts and opaque message ids only: no patient, phone or text.
 */
export const FAMILIES = {
  reminders: ["APPOINTMENT_REMINDER", "RECALL_REMINDER", "PAYMENT_REMINDER"],
  confirmations: ["APPOINTMENT_CONFIRMATION", "APPOINTMENT_CHANGE", "WAITLIST_OFFER"],
  otp: ["ACCOUNT_SECURITY"],
  receipts: ["PRESCRIPTION_UPDATE"],
  ownerDigests: ["STAFF_ALERT", "REPORT_DELIVERY"],
  other: ["FAMILY_UPDATE", "CONVERSATIONAL_REPLY", "REVIEW_INVITATION", "MARKETING", "SAFETY_ALERT"],
} as const;
export type Family = keyof typeof FAMILIES;
export const MIN_SAMPLE = 30;

type ShadowDiff = { match: boolean; legacyChannel: string | null; hubChannel: string | null; legacySuppressed: boolean; hubSuppressed: boolean; hubError?: string };
export type ParityRow = { id: string; templateKey: string | null; status: string; metadata: unknown };
export type FamilyParity = {
  messages: number;
  routable: number;
  shadowed: number;
  matches: number;
  mismatches: number;
  mismatchKinds: Record<"CHANNEL_DIFFERS" | "HUB_WOULD_SUPPRESS" | "HUB_WOULD_SEND_LEGACY_SUPPRESSED" | "HUB_REFUSED", number>;
  hubRefusalCodes: Record<string, number>;
  notShadowed: number;
  sampleMismatchIds: string[];
  verdict: "PARITY_HOLDS" | "MISMATCHES" | "INCOMPLETE_COVERAGE" | "SAMPLE_TOO_SMALL" | "NO_TRAFFIC";
};
export type ParityReport = { generatedAt: string; from: string; to: string; minSample: number; families: Record<Family, FamilyParity>; notRoutable: number; note: string };

const familyOf = (purpose: string | null): Family | null => {
  if (!purpose) return null;
  for (const [f, ps] of Object.entries(FAMILIES)) if ((ps as readonly string[]).includes(purpose)) return f as Family;
  return "other";
};
const empty = (): FamilyParity => ({ messages: 0, routable: 0, shadowed: 0, matches: 0, mismatches: 0, mismatchKinds: { CHANNEL_DIFFERS: 0, HUB_WOULD_SUPPRESS: 0, HUB_WOULD_SEND_LEGACY_SUPPRESSED: 0, HUB_REFUSED: 0 }, hubRefusalCodes: {}, notShadowed: 0, sampleMismatchIds: [], verdict: "NO_TRAFFIC" });

/** Pure aggregation (tested on its own). Queued/processing rows are skipped: the legacy outcome is not final yet. */
export function aggregateParity(rows: ParityRow[], window: { from: Date; to: Date }, minSample = MIN_SAMPLE, now = new Date()): ParityReport {
  const families = Object.fromEntries(Object.keys(FAMILIES).map((f) => [f, empty()])) as Record<Family, FamilyParity>;
  let notRoutable = 0;
  for (const r of rows) {
    if (r.status === "QUEUED" || r.status === "PROCESSING") continue;
    const fam = familyOf(purposeForTemplate(r.templateKey));
    if (!fam) { notRoutable++; continue; }
    const f = families[fam];
    f.messages++;
    f.routable++;
    const meta = r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata) ? (r.metadata as Record<string, unknown>) : {};
    const d = meta.commsShadow as ShadowDiff | undefined;
    if (!d || typeof d.match !== "boolean") { f.notShadowed++; continue; }
    f.shadowed++;
    if (d.match) { f.matches++; continue; }
    f.mismatches++;
    if (d.hubError) { f.mismatchKinds.HUB_REFUSED++; f.hubRefusalCodes[d.hubError] = (f.hubRefusalCodes[d.hubError] ?? 0) + 1; }
    else if (d.hubSuppressed && !d.legacySuppressed) f.mismatchKinds.HUB_WOULD_SUPPRESS++;
    else if (!d.hubSuppressed && d.legacySuppressed) f.mismatchKinds.HUB_WOULD_SEND_LEGACY_SUPPRESSED++;
    else f.mismatchKinds.CHANNEL_DIFFERS++;
    if (f.sampleMismatchIds.length < 10) f.sampleMismatchIds.push(r.id);
  }
  for (const f of Object.values(families)) {
    f.verdict = f.routable === 0 ? "NO_TRAFFIC" : f.mismatches > 0 ? "MISMATCHES" : f.notShadowed > 0 ? "INCOMPLETE_COVERAGE" : f.shadowed < minSample ? "SAMPLE_TOO_SMALL" : "PARITY_HOLDS";
  }
  return {
    generatedAt: now.toISOString(), from: window.from.toISOString(), to: window.to.toISOString(), minSample, families, notRoutable,
    note: "Read-only SHADOW comparison; nothing was switched. Sign-in codes go through the hub with the legacy sender as fallback (they are never dry-run: a dry run would carry the code), so they are not in this report.",
  };
}

/** Loads the window's outbound messages (one organisation or all) and aggregates them. Reads only. */
export async function commsParityReport(prisma: Pick<PrismaClient, "outboundMessage">, opts: { from: Date; to: Date; tenantId?: string; minSample?: number }): Promise<ParityReport> {
  const rows: ParityRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.outboundMessage.findMany({
      where: { createdAt: { gte: opts.from, lt: opts.to }, ...(opts.tenantId ? { tenantId: opts.tenantId } : {}) },
      select: { id: true, templateKey: true, status: true, metadata: true },
      orderBy: { id: "asc" }, take: 2000, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    rows.push(...page);
    if (page.length < 2000) break;
    cursor = page[page.length - 1]!.id;
  }
  return aggregateParity(rows, opts, opts.minSample);
}
