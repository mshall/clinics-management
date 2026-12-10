import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/http";
import { useAuthStore } from "@/stores/auth-store";

export type Metric = { id: string; label: string; status: "OK" | "INSUFFICIENT_DATA" | "UNSUPPORTED"; valueMinor: number | null; currency: string; nature: "ACTUAL" | "ESTIMATED" };
export type Finding = { ruleId: string; dedupeKey: string; severity: "P1" | "P2"; title: { en: string; ar: string }; evidence: unknown[]; impact: { amountMinor: number; currency: string } | null };
export type ActionStatus = "DETECTED" | "INVESTIGATING" | "ANALYZED" | "RECOMMENDED" | "APPROVED" | "ASSIGNED" | "EXECUTING" | "EXECUTED" | "MEASURED" | "VERIFIED" | "DISMISSED" | "COMPENSATED";
export type ActionItem = {
  id: string; ruleId: string; status: ActionStatus; version: number; facts: string[]; possibleCauses: string[]; recommendation: string | null;
  evidence: { sourceType: string; sourceId: string }[]; currency: string | null; estimatedImpactMinor: number | null; realisedMinor: number | null;
};
export type CommandCenter = {
  asOf: string;
  view: {
    scope: { from: string; to: string; currency: string };
    sections: {
      howIsBusiness: Metric[];
      moneyLost: Finding[];
      waste: Finding[];
      needsAttention: Finding[];
      actions: ActionItem[];
      valueDelivered: { openEstimatedMinor: number; verifiedRealisedMinor: number; verifiedCount: number };
    };
    notChecked: string[];
  };
  workQueue: { code: string; severity: "P0" | "P1" | "P2"; count: number; oldestAt: string | null; href: string }[];
  services: { currency: string; items: { catalogItemId: string | null; name: string; count: number; revenueMinor: number; directCostMinor: number | null; marginMinor: number | null }[] };
  retention: { cohortSize: number; lapsed: number };
};

/** The endpoint answers 404 while the server switch is off and 403 for other roles; both simply hide the screen. */
export function useCommandCenter(locale = "en") {
  const user = useAuthStore((s) => s.user);
  const maybeAllowed = Boolean(user?.isTenantOwner) || user?.role === "group_admin" || user?.role === "clinic_admin";
  const lang = locale.startsWith("ar") ? "ar" : "en";
  return useQuery({ queryKey: ["command-center", lang], queryFn: () => apiGet<CommandCenter>(`/api/v1/fi/command-center?locale=${lang}`), enabled: maybeAllowed, retry: false, staleTime: 60_000 });
}

export function useCommandCenterActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["command-center"] });
  return {
    detect: useMutation({ mutationFn: () => apiPost<{ created: number }>("/api/v1/fi/detect", {}), onSettled: refresh }),
    run: useMutation({ mutationFn: (v: { id: string; expectedVersion: number; command: Record<string, unknown> }) => apiPost<ActionItem>(`/api/v1/fi/actions/${v.id}/commands`, { command: v.command, expectedVersion: v.expectedVersion }), onSettled: refresh }),
  };
}
