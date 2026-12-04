import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost } from "@/lib/http";
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "../nurse/nurse-shared";
import { fmtDate, fmtDateTime, useErrorText } from "../nurse/nurse-shared-utils";

/**
 * FC-WC (founder, 4 Dec 2026): pages for the shared rows opened to every clinic. New pages only; the API (`/clinic/wc/*`) decides who may see what.
 *  S08 quality: answers come from the Kiorex survey page (public feedback is collected once, by Kiorex); low scores open complaints for the manager.
 *  S12 credential expiry alerts. S19 patient data requests.
 */
const BASE = "/api/v1/clinic/wc";

type Ticket = { id: string; appointmentId: string; state: string; nps: number | null; comment: string | null; source: string; ackOverdue: boolean; resolveOverdue: boolean };
type Summary = { windowDays: number; nps: { n: number; nps: number | null }; csatBps: number | null; responses: { total: number; fromKiorexSurvey: number; lowScore: number }; openTickets: Ticket[] };

export function QualityPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const q = useQuery({ queryKey: ["clinic-wc", "feedback"], queryFn: () => apiGet<Summary>(`${BASE}/feedback/summary`) });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const move = useMutation({
    mutationFn: (x: { id: string; to: string }) => apiPost(`${BASE}/feedback/${x.id}/ticket`, { to: x.to, note: notes[x.id] || undefined }),
    onSuccess: () => { toast.success(t("quality.ticketMoved")); void qc.invalidateQueries({ queryKey: ["clinic-wc", "feedback"] }); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <PageShell title={t("quality.title")} subtitle={t("quality.subtitle")} testId="quality-page">
      {q.isLoading ? <LoadingBlock /> : q.isError ? <ErrorBlock error={q.error} onRetry={() => void q.refetch()} /> : q.data ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label={t("quality.nps")} value={q.data.nps.nps == null ? "—" : String(q.data.nps.nps)} hint={t("quality.responses", { count: q.data.nps.n })} />
            <Stat label={t("quality.satisfaction")} value={q.data.csatBps == null ? "—" : `${Math.round(q.data.csatBps / 100)}%`} hint={t("quality.lastDays", { days: q.data.windowDays })} />
            <Stat label={t("quality.lowScores")} value={String(q.data.responses.lowScore)} hint={t("quality.fromKiorex", { count: q.data.responses.fromKiorexSurvey })} />
          </div>
          <Card>
            <CardHeader><CardTitle className="text-base">{t("quality.openComplaints")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {q.data.openTickets.length === 0 ? <EmptyBlock message={t("quality.noComplaints")} /> : q.data.openTickets.map((tk) => (
                <div key={tk.id} className="space-y-2 rounded-xl border p-3" data-testid="quality-ticket">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone={tk.state === "OPEN" ? "bad" : "warn"}>{t(`quality.state.${tk.state}`)}</StatusPill>
                    {tk.nps != null ? <span className="text-sm ltr-nums">{t("quality.score", { score: tk.nps })}</span> : null}
                    {tk.ackOverdue ? <StatusPill tone="bad">{t("quality.ackOverdue")}</StatusPill> : null}
                    {tk.resolveOverdue ? <StatusPill tone="bad">{t("quality.resolveOverdue")}</StatusPill> : null}
                  </div>
                  {tk.comment ? <p className="whitespace-pre-wrap text-sm" dir="auto">{tk.comment}</p> : null}
                  <Field label={t("quality.note")} htmlFor={`note-${tk.id}`}>
                    <Textarea id={`note-${tk.id}`} value={notes[tk.id] ?? ""} onChange={(e) => setNotes({ ...notes, [tk.id]: e.target.value })} rows={2} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {tk.state === "OPEN" ? <Button type="button" variant="outline" className="min-h-11" disabled={move.isPending} onClick={() => move.mutate({ id: tk.id, to: "ACKNOWLEDGED" })}>{t("quality.acknowledge")}</Button> : null}
                    <Button type="button" className="min-h-11" disabled={move.isPending || !(notes[tk.id] ?? "").trim()} onClick={() => move.mutate({ id: tk.id, to: "RESOLVED" })}>{t("quality.resolve")}</Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">{t("quality.kiorexNote")}</p>
        </>
      ) : null}
    </PageShell>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold ltr-nums">{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

type Alert = { credentialId: string; staffRef: string; staffName: string | null; kind: string; expiresOn: string; daysLeft: number; threshold: number; level: "NOTICE" | "WARNING" | "EXPIRED" };

export function CredentialAlertsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["clinic-wc", "credentials"], queryFn: () => apiGet<{ items: Alert[] }>(`${BASE}/credentials/alerts`) });
  return (
    <PageShell title={t("credentialAlerts.title")} subtitle={t("credentialAlerts.subtitle")} testId="credential-alerts-page">
      {q.isLoading ? <LoadingBlock /> : q.isError ? <ErrorBlock error={q.error} onRetry={() => void q.refetch()} /> : (q.data?.items.length ?? 0) === 0 ? <EmptyBlock message={t("credentialAlerts.none")} /> : (
        <ul className="space-y-2" aria-label={t("credentialAlerts.title")}>
          {q.data!.items.map((a) => (
            <li key={a.credentialId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" data-testid="credential-alert">
              <div>
                <p className="font-medium">{a.staffName ?? t("credentialAlerts.unknownStaff")}</p>
                <p className="text-sm text-muted-foreground">{t("credentialAlerts.expiresOn", { date: fmtDate(a.expiresOn) })}</p>
              </div>
              <StatusPill tone={a.level === "NOTICE" ? "warn" : "bad"}>
                {a.level === "EXPIRED" ? t("credentialAlerts.expired") : t("credentialAlerts.daysLeft", { count: a.daysLeft })}
              </StatusPill>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("credentialAlerts.blockNote")}</p>
    </PageShell>
  );
}

type DataRequest = { requestId: string; subjectRef: string; kind: string; state: string; receivedAt: string; dueOn: string; extended: boolean; overdue: boolean };
const KINDS = ["ACCESS", "PORTABILITY", "CORRECTION", "ERASURE", "OBJECTION"] as const;

export function DataRequestsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const q = useQuery({ queryKey: ["clinic-wc", "data-requests"], queryFn: () => apiGet<{ items: DataRequest[] }>(`${BASE}/data-requests`) });
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [kind, setKind] = useState<string>("ACCESS");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["clinic-wc", "data-requests"] });
  const create = useMutation({
    mutationFn: () => apiPost(`${BASE}/data-requests`, { patientId: patient!.id, kind }),
    onSuccess: () => { toast.success(t("dataRequests.logged")); setPatient(null); refresh(); },
    onError: (e) => toast.error(errText(e)),
  });
  const verify = useMutation({
    mutationFn: (id: string) => apiPost(`${BASE}/data-requests/${id}/move`, { to: "IDENTITY_VERIFIED", identityMethod: "NATIONAL_ID_SEEN" }),
    onSuccess: () => { toast.success(t("dataRequests.verified")); refresh(); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <PageShell title={t("dataRequests.title")} subtitle={t("dataRequests.subtitle")} testId="data-requests-page">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("dataRequests.new")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <PatientPicker value={patient} onChange={setPatient} label={t("dataRequests.patient")} id="dsr-patient" />
          <Field label={t("dataRequests.kind")} htmlFor="dsr-kind">
            <select id="dsr-kind" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => <option key={k} value={k}>{t(`dataRequests.kinds.${k}`)}</option>)}
            </select>
          </Field>
          <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!patient || create.isPending} onClick={() => create.mutate()}>{t("dataRequests.log")}</Button>
        </CardContent>
      </Card>
      {q.isLoading ? <LoadingBlock /> : q.isError ? <ErrorBlock error={q.error} onRetry={() => void q.refetch()} /> : (q.data?.items.length ?? 0) === 0 ? <EmptyBlock message={t("dataRequests.none")} /> : (
        <ul className="space-y-2">
          {q.data!.items.map((r) => (
            <li key={r.requestId} className="space-y-2 rounded-xl border p-3" data-testid="data-request">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t(`dataRequests.kinds.${r.kind}`)}</span>
                <StatusPill tone={r.overdue ? "bad" : r.state === "FULFILLED" || r.state === "CLOSED" ? "ok" : "muted"}>{t(`dataRequests.states.${r.state}`, r.state)}</StatusPill>
                {r.overdue ? <StatusPill tone="bad">{t("dataRequests.overdue")}</StatusPill> : null}
              </div>
              <p className="text-sm text-muted-foreground">{t("dataRequests.received", { date: fmtDateTime(r.receivedAt) })} · {t("dataRequests.due", { date: fmtDate(r.dueOn) })}{r.extended ? ` · ${t("dataRequests.extended")}` : ""}</p>
              {r.state === "RECEIVED" ? <Button type="button" variant="outline" className="min-h-11" disabled={verify.isPending} onClick={() => verify.mutate(r.requestId)}>{t("dataRequests.verifyIdentity")}</Button> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("dataRequests.counselNote")}</p>
    </PageShell>
  );
}
