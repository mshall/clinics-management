import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/http";
import { useAuthStore } from "@/stores/auth-store";

export type Workspace = { enabled: boolean; templateLive: boolean; features: { outcomes: boolean; hepApp: boolean; groups: boolean; insurance: boolean } };

/** T01 — whether this organisation has the physiotherapy workspace (explicitly enabled pack_physio). General clinics: enabled false, nav hidden. */
export function usePhysioWorkspace() {
  const hasToken = useAuthStore((s) => Boolean(s.accessToken));
  return useQuery({ queryKey: ["physio", "workspace"], queryFn: () => apiGet<Workspace>("/api/v1/clinical/physio/wc/workspace"), enabled: hasToken, staleTime: 5 * 60_000, retry: false });
}

export type Exercise = { ref: string; libraryItemId?: string; nameEn: string; nameAr: string; sets?: number | null; reps?: number | null; holdSeconds?: number | null; timesPerDay?: number; media?: { key: string; contentType: string }[] };
export type Plan = { id: string; patientId: string; status: "ACTIVE" | "DISCHARGED"; sessionCount: number; sessionsCompleted: number; sessionsRemaining: number; frequencyPerWeek: number; homeProgramme: Exercise[]; dischargeSummary: string | null; createdAt: string; authorisation: { payerName: string; authRef: string; authorisedSessions: number; used: number; remaining: number } | null };
export type Outcomes = { items: { instrument: string; nameEn: string; nameAr: string; higherIsBetter: boolean; baseline: number; latest: number; improvement: number; points: { at: string; score: number; band: string; completedBy: string }[] }[] };
export type Episode = {
  plan: Plan;
  referral: { referringDoctorName: string | null; diagnosis: string | null; source: string } | null;
  assessment: { id: string; complaint: string; painNrs: number; bodyChart: unknown[] } | null;
  notes: { id: string; sessionNo: number; subjective: string; intervention: string; response: string; nextPlan: string; createdAt: string }[];
  points: { kind: string; label: string; value: number; unit: string; at: string }[];
  outcomes: Outcomes;
  authorisations: { id: string; payerName: string; authRef: string; authorisedSessions: number; status: string }[];
  authorisation: Plan["authorisation"];
  adherence: { windowDays: number; overallPct: number; exercises: { ref: string; nameEn: string; nameAr: string; daysDone: number; pct: number; lastDone: string | null }[] };
};
