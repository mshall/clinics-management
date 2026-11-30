import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPatch, apiPost } from "@/lib/http";
import "./radiology-referrals-i18n";

export { errorCodeOf, bodyOf } from "@/features/lab-orders/lab-orders-api";

export const MODALITIES = ["XR", "US", "CT", "MR", "MG", "DX", "NM", "PT", "FL", "BMD", "OPG", "CBCT", "CEPH", "OTHER"] as const;
export type Modality = (typeof MODALITIES)[number];
export type RadPriority = "ROUTINE" | "URGENT" | "STAT";
export type Laterality = "NA" | "LEFT" | "RIGHT" | "BILATERAL";
export type RadExam = { nameEn: string; nameAr?: string; bodyRegion?: string; laterality?: Laterality; contrast?: boolean };

export type RadiologyReferralRow = {
  id: string;
  status: "DRAFT" | "ISSUED" | "CANCELLED";
  version: number;
  modality: Modality;
  priority: RadPriority;
  clinicalInfo: string | null;
  preferredCentreName: string | null;
  exams: RadExam[];
  createdByUserId: string | null;
  snapshot: { version: number; validUntil: string; status: string; expired: boolean } | null;
};

const base = "/api/v1/clinical/radiology-referrals";
export const radKeys = { all: ["radiology-referrals"] as const };

export const useRadiologyReferrals = (encounterId: string) =>
  useQuery({ queryKey: [...radKeys.all, "list", encounterId], queryFn: () => apiGet<RadiologyReferralRow[]>(`${base}?encounterId=${encodeURIComponent(encounterId)}`) });

export function useRadiologyMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: radKeys.all });
  return {
    create: useMutation({ mutationFn: (b: Record<string, unknown>) => apiPost<{ id: string }>(base, b), onSuccess: () => void refresh() }),
    update: useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) => apiPatch(`${base}/${v.id}`, v.body), onSuccess: () => void refresh() }),
    issue: useMutation({ mutationFn: (v: { id: string; acknowledgeDuplicates?: boolean }) => apiPost<{ version: number; verifyUrl: string | null }>(`${base}/${v.id}/issue`, { acknowledgeDuplicates: v.acknowledgeDuplicates }), onSuccess: () => void refresh() }),
    amend: useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) => apiPost<{ version: number; verifyUrl: string | null }>(`${base}/${v.id}/amend`, v.body), onSuccess: () => void refresh() }),
    cancel: useMutation({ mutationFn: (v: { id: string; reasonCode: string; reason: string }) => apiPost(`${base}/${v.id}/cancel`, { reasonCode: v.reasonCode, reason: v.reason }), onSuccess: () => void refresh() }),
  };
}
