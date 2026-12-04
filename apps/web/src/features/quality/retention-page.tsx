import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/http";
import { EmptyBlock, Field, LoadingBlock, PageShell, selectClass, StatusPill } from "../nurse/nurse-shared";
import { fmtDateTime, useErrorText } from "../nurse/nurse-shared-utils";

/** CM09 (clinic.data_retention_v2): what the retention rules would keep, and legal holds. Owner only. Nothing is ever deleted from here. */
type Overview = { market: string; disposalEnabled: false; approvedRules: unknown[]; recordTypes: Record<string, Record<string, number>>; activeHolds: number };
type Hold = { id: string; patientId: string | null; recordType: string | null; reason: string; placedAt: string; releasedAt: string | null };
const BASE = "/api/v1/compliance/retention";
const TYPES = ["PATIENT", "ENCOUNTER", "INVOICE", "PATIENT_DOCUMENT", "APPOINTMENT"] as const;

export function RetentionPage() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const ov = useQuery({ queryKey: ["retention"], queryFn: () => apiGet<Overview>(BASE) });
  const holds = useQuery({ queryKey: ["retention", "holds"], queryFn: () => apiGet<{ items: Hold[] }>(`${BASE}/holds`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["retention"] });
  const [f, setF] = useState({ mrn: "", recordType: "", reason: "" });
  const place = useMutation({
    mutationFn: () => apiPost(`${BASE}/holds`, { patientMrn: f.mrn.trim() || null, recordType: f.recordType || null, reason: f.reason }),
    onSuccess: () => { toast.success(t("retention.holdPlaced")); setF({ mrn: "", recordType: "", reason: "" }); refresh(); },
    onError: (e) => toast.error(errText(e)),
  });
  const release = useMutation({ mutationFn: (id: string) => apiPost(`${BASE}/holds/${id}/release`, {}), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  return (
    <PageShell title={t("retention.title")} subtitle={t("retention.subtitle")} testId="retention-page">
      <p className="rounded-lg border border-[hsl(var(--warning)/0.3)] bg-[hsl(var(--warning)/0.08)] px-3 py-2 text-sm" role="note">{t("retention.disposalDisabled")}</p>
      {ov.isLoading ? <LoadingBlock /> : ov.data ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("retention.overview")}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {ov.data.approvedRules.length === 0 ? <p className="text-muted-foreground">{t("retention.noApprovedRules")}</p> : null}
            <ul className="space-y-1">
              {Object.entries(ov.data.recordTypes).map(([type, counts]) => (
                <li key={type} className="flex flex-wrap justify-between gap-2 rounded-lg border p-2">
                  <span className="font-medium">{t(`retention.types.${type}`, { defaultValue: type })}</span>
                  <span className="flex flex-wrap gap-2">{Object.entries(counts).map(([reason, n]) => <StatusPill key={reason} tone={reason === "LEGAL_HOLD" ? "warn" : "muted"}>{t(`retention.reasons.${reason}`, { defaultValue: reason })}: <span className="ltr-nums">{n}</span></StatusPill>)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader><CardTitle className="text-base">{t("retention.holds")}</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Field label={t("retention.patientMrn")} htmlFor="rt-mrn" hint={t("retention.patientMrnHint")}><Input id="rt-mrn" dir="ltr" className="min-h-11" value={f.mrn} onChange={(e) => setF({ ...f, mrn: e.target.value })} /></Field>
            <Field label={t("retention.recordType")} htmlFor="rt-type">
              <select id="rt-type" className={selectClass} value={f.recordType} onChange={(e) => setF({ ...f, recordType: e.target.value })}>
                <option value="">{t("retention.allTypes")}</option>
                {TYPES.map((x) => <option key={x} value={x}>{t(`retention.types.${x}`)}</option>)}
              </select>
            </Field>
            <Field label={t("retention.reason")} htmlFor="rt-reason"><Input id="rt-reason" className="min-h-11" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          </div>
          <Button type="button" className="min-h-11" disabled={f.reason.trim().length < 5 || place.isPending} onClick={() => place.mutate()}>{t("retention.placeHold")}</Button>
          {holds.isLoading ? <LoadingBlock /> : (holds.data?.items.length ?? 0) === 0 ? <EmptyBlock message={t("retention.noHolds")} /> : (
            <ul className="space-y-2">
              {holds.data!.items.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2" data-testid="rt-hold">
                  <span>
                    <StatusPill tone={h.releasedAt ? "muted" : "warn"}>{h.releasedAt ? t("retention.released") : t("retention.active")}</StatusPill>{" "}
                    {h.patientId ? t("retention.onePatient") : t("retention.wholeOrg")}{h.recordType ? ` · ${t(`retention.types.${h.recordType}`)}` : ""} · {h.reason} · {fmtDateTime(h.placedAt)}
                  </span>
                  {!h.releasedAt ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => release.mutate(h.id)}>{t("retention.release")}</Button> : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
