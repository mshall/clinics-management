import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiDelete, apiFetchBlob, apiGet, apiPatch, apiPost, apiPut } from "@/lib/http";
import "./lab-orders-i18n";

export type LabPriority = "ROUTINE" | "URGENT" | "STAT";
export type LabCollection = "LAB_VISIT" | "HOME" | "EITHER";

export type CatalogueHit = { catalogItemId: string; code: string; nameEn: string; nameAr: string; category: string; loincNum: string | null; labTestCode: string | null; mapped: boolean };
export type DraftTest = { key: string; catalogItemId?: string; nameEn: string; nameAr?: string; loincNum?: string | null; labTestCode?: string | null; mapped: boolean };

export type LabOrderItem = { id: string; code: string | null; nameEn: string; nameAr: string; loincNum: string | null; labTestCode: string | null; unmapped: boolean; catalogItemId?: string | null };
export type LabOrderRow = {
  id: string; status: string; labPriority: LabPriority | null; collectionType: LabCollection | null; clinicalInfo: string | null; labVersion: number; labDocStatus: string | null;
  labStatus: string | null; labOrderNumber: string | null; preferredLabName: string | null; orderedAt: string | null; createdAt: string; patientId: string; createdByUserId: string | null;
  patient?: { id: string; firstNameEn: string; lastNameEn: string };
  labOrigin?: "IN_PERSON" | "TELEMEDICINE" | null;
  items: LabOrderItem[]; snapshot: { version: number; validUntil: string; status: string; expired: boolean } | null; resultCount: number; withdrawnCount: number;
};
export type LabValue = { id: string; analyteName: string; valueNum: string | null; valueText: string | null; unit: string | null; refLow: string | null; refHigh: string | null; refText: string | null; flag: string | null; method: string | null; withdrawn: boolean };
export type LabImport = { id: string; reportId: string; reportVersion: number; labName: string | null; secureLink: string | null; status: "ACTIVE" | "WITHDRAWN" | "SUPERSEDED"; withdrawReasonCode: string | null; withdrawnAt: string | null; supersededByVersion?: number | null; supersededAt?: string | null; signedAt: string | null; followUpAppointmentId: string | null; values: LabValue[] };
export type LabSnapshotView = { id: string; version: number; status: string; issuedAt: string; validUntil: string; expired: boolean; digestSha256: string; trustLevel: string; integrityOk: boolean; supersedeReasonCode: string | null; cancelReasonCode: string | null };
export type CriticalAlert = { id: string; alertId: string; level: number; status: "OPEN" | "ACKNOWLEDGED"; escalatedAt: string; acknowledgedAt: string | null; clinicalOrderId: string | null; patient: { id: string; firstNameEn: string; lastNameEn: string } | null; tests: string[]; mine: boolean };
export type LabOrderDetail = LabOrderRow & { labSnapshots: LabSnapshotView[]; labResults: LabImport[]; criticalAlerts: CriticalAlert[]; clinicId: string };
export type TrendPoint = { valueNum: number; collectedAt: string | null; releasedAt: string | null; flag?: string | null; refLow?: number | null; refHigh?: number | null };
export type TrendSeries = { key: string; analyteName: string; unit: string | null; unitFamily: string | null; method: string; points: TrendPoint[] };
export type TrendResult = { series: TrendSeries[]; notComparable: boolean; notice: string | null };

export type PolicyRule = { id: string; scope: "PLATFORM" | "ORGANISATION"; matchKind: "LOINC" | "CODE" | "NAME"; matchValue: string; classification: "RESTRICTED" | "CONTROLLED"; effect: "BLOCK" | "ALLOW"; reason: string; source: string; active: boolean; createdAt: string; editable: boolean };
export type PolicyOverview = { gate: { setting: string; mode: "OFF" | "WARN" | "ENFORCE"; changedBy: "PLATFORM" }; validity: { defaultDays: number; caps: { URGENT: number; STAT: number } }; rules: PolicyRule[] };
export type NewPolicyRule = { matchKind: PolicyRule["matchKind"]; matchValue: string; classification: PolicyRule["classification"]; effect: PolicyRule["effect"]; reason: string };

const base = "/api/v1/clinical/lab-orders";
export const labKeys = { all: ["lab-orders"] as const };

export function errorCodeOf(e: unknown): string | null {
  if (e instanceof ApiError && e.body && typeof e.body === "object") {
    const b = e.body as { errorCode?: string; code?: string; message?: { errorCode?: string } };
    return b.errorCode ?? b.code ?? b.message?.errorCode ?? null;
  }
  return null;
}
export const bodyOf = (e: unknown) => (e instanceof ApiError && e.body && typeof e.body === "object" ? (e.body as Record<string, unknown>) : {});

export const useLabOrders = (params: { patientId?: string; encounterId?: string } = {}) =>
  useQuery({
    queryKey: [...labKeys.all, "list", params],
    queryFn: () => apiGet<LabOrderRow[]>(`${base}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString()}`),
  });
export const useLabOrder = (id: string | undefined) => useQuery({ queryKey: [...labKeys.all, "one", id], enabled: Boolean(id), queryFn: () => apiGet<LabOrderDetail>(`${base}/${id}`) });
export const useCatalogue = (q: string) => useQuery({ queryKey: [...labKeys.all, "catalogue", q], queryFn: () => apiGet<CatalogueHit[]>(`${base}/catalogue?q=${encodeURIComponent(q)}`), staleTime: 15_000 });
export const useEligibleLabs = () => useQuery({ queryKey: [...labKeys.all, "labs"], queryFn: () => apiGet<{ labId: string; name: string; nameAr: string | null; acceptsHome: boolean }[]>(`${base}/eligible-labs`) });
export const useCritical = (status?: "OPEN" | "ACKNOWLEDGED") => useQuery({ queryKey: [...labKeys.all, "critical", status], queryFn: () => apiGet<CriticalAlert[]>(`${base}/critical${status ? `?status=${status}` : ""}`) });
export const useAnalytes = (patientId: string | undefined) => useQuery({ queryKey: [...labKeys.all, "analytes", patientId], enabled: Boolean(patientId), queryFn: () => apiGet<{ analyteKey: string; analyteName: string; count: number }[]>(`${base}/patients/${patientId}/analytes`) });
export const useTrend = (patientId: string | undefined, analyteKey: string | undefined) =>
  useQuery({ queryKey: [...labKeys.all, "trend", patientId, analyteKey], enabled: Boolean(patientId && analyteKey), queryFn: () => apiGet<TrendResult>(`${base}/patients/${patientId}/trend?analyteKey=${encodeURIComponent(analyteKey!)}`) });

export const usePolicy = () => useQuery({ queryKey: [...labKeys.all, "policy"], queryFn: () => apiGet<PolicyOverview>(`${base}/policy`) });

/** The printable order (issued snapshot, full digest, QR). Fetched with the session token and opened as a file, never a public link. */
export async function openLabOrderPdf(id: string): Promise<void> {
  const { blob } = await apiFetchBlob(`${base}/${id}/pdf`);
  const url = URL.createObjectURL(blob);
  const w = window.open(url, "_blank"); // a blob of our own origin: nothing to protect from, and noopener would leave the new tab blank
  if (w) w.opener = null;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function usePolicyMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: [...labKeys.all, "policy"] });
  return {
    add: useMutation({ mutationFn: (b: NewPolicyRule) => apiPost<PolicyRule>(`${base}/policy`, b), onSuccess: () => void refresh() }),
    remove: useMutation({ mutationFn: (id: string) => apiDelete(`${base}/policy/${id}`), onSuccess: () => void refresh() }),
  };
}

export function useLabMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: labKeys.all });
  const clinical = () => qc.invalidateQueries({ queryKey: ["clinical", "orders"] });
  return {
    create: useMutation({ mutationFn: (b: Record<string, unknown>) => apiPost<LabOrderRow>(base, b), onSuccess: () => void refresh() }),
    createFromVisit: useMutation({ mutationFn: (v: { appointmentId: string; body: Record<string, unknown> }) => apiPost<LabOrderRow>(`${base}/telehealth/${v.appointmentId}`, v.body), onSuccess: () => void refresh() }),
    issue: useMutation({ mutationFn: (v: { id: string; acknowledgeDuplicates?: boolean }) => apiPost<{ version: number; verifyUrl: string | null; alreadyIssued: boolean }>(`${base}/${v.id}/issue`, { acknowledgeDuplicates: v.acknowledgeDuplicates }), onSuccess: () => { void refresh(); void clinical(); } }),
    amend: useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) => apiPost<{ version: number }>(`${base}/${v.id}/amend`, v.body), onSuccess: () => { void refresh(); void clinical(); } }),
    cancel: useMutation({ mutationFn: (v: { id: string; reasonCode: string; reason: string }) => apiPost(`${base}/${v.id}/cancel`, { reasonCode: v.reasonCode, reason: v.reason }), onSuccess: () => { void refresh(); void clinical(); } }),
    repeat: useMutation({ mutationFn: (id: string) => apiPost<{ id: string }>(`${base}/${id}/repeat`, {}), onSuccess: () => void refresh() }),
    update: useMutation({ mutationFn: (v: { id: string; body: Record<string, unknown> }) => apiPatch(`${base}/${v.id}`, v.body), onSuccess: () => void refresh() }),
    ack: useMutation({ mutationFn: (v: { id: string; note?: string }) => apiPost(`${base}/critical/${v.id}/acknowledge`, { note: v.note }), onSuccess: () => void refresh() }),
    mapping: useMutation({ mutationFn: (v: { catalogItemId: string; loincNum?: string; labTestCode?: string }) => apiPut(`${base}/catalogue/${v.catalogItemId}/mapping`, { loincNum: v.loincNum, labTestCode: v.labTestCode }), onSuccess: () => void refresh() }),
    followUp: useMutation({
      mutationFn: async (v: { importId: string; clinicId: string; patientId: string; clinicianId: string; startsAt: string }) => {
        const appt = await apiPost<{ id: string }>("/api/v1/appointments", { clinicId: v.clinicId, patientId: v.patientId, clinicianId: v.clinicianId, startsAt: v.startsAt });
        return apiPost(`${base}/results/${v.importId}/follow-up`, { appointmentId: appt.id });
      },
      onSuccess: () => void refresh(),
    }),
  };
}

export function labOrderBadge(o: LabOrderRow): { key: string; variant: "default" | "secondary" | "muted" | "outline" } {
  if (o.status === "CANCELLED") return { key: "status.CANCELLED", variant: "muted" };
  if (o.snapshot?.expired) return { key: "status.expired", variant: "muted" };
  if (o.status === "RESULTS_READY") return { key: "status.RESULTS_READY", variant: "default" };
  return { key: `status.${o.status}`, variant: o.status === "DRAFT" ? "outline" : "secondary" };
}

