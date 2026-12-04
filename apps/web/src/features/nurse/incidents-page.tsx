import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost } from "@/lib/http";
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "./nurse-shared";
import { fmtDateTime, useErrorText } from "./nurse-shared-utils";

const CATEGORIES = ["FALL", "MEDICATION_ERROR", "NEAR_MISS", "PRESSURE_INJURY", "EQUIPMENT", "VIOLENCE", "OTHER"] as const;
const HARM = ["NONE", "MINOR", "MODERATE", "SEVERE", "DEATH"] as const;
type Action = { id: string; text: string; dueOn?: string | null; doneAt?: string | null };
type Incident = { id: string; category: string; harm: string; status: "OPEN" | "UNDER_REVIEW" | "CLOSED"; occurredAt: string | null; summary: string; immediateAction: string | null; patientId: string | null; reportedById: string | null; reviewedById: string | null; reviewNote: string | null; actions: Action[]; createdAt: string };
const tone = (s: Incident["status"]) => (s === "CLOSED" ? "ok" : s === "UNDER_REVIEW" ? "warn" : "bad");
const harmTone = (h: string) => (h === "SEVERE" || h === "DEATH" ? "bad" : h === "MODERATE" ? "warn" : "muted");

/** N05 — incident register: anyone reports; a manager who did not report it reviews, records corrective actions and closes it when all are done. */
export function NurseIncidentsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["nurse", "incidents", status], queryFn: () => apiGet<{ items: Incident[]; counts: Record<string, number> }>(`/api/v1/nurse/incidents${status ? `?status=${status}` : ""}`) });
  const [form, setForm] = useState({ category: "FALL", harm: "NONE", occurredAt: new Date().toISOString().slice(0, 16), summary: "", immediateAction: "" });
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const report = useMutation({
    mutationFn: () => apiPost<Incident>("/api/v1/nurse/incidents", { ...form, occurredAt: new Date(form.occurredAt).toISOString(), patientId: patient?.id, clientRef: crypto.randomUUID() }),
    onSuccess: () => {
      toast.success(t("nurse.wc.incidents.reported"));
      setForm({ ...form, summary: "", immediateAction: "" });
      void qc.invalidateQueries({ queryKey: ["nurse", "incidents"] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <PageShell title={t("nurse.wc.incidents.title")} subtitle={t("nurse.wc.incidents.subtitle")} testId="nurse-incidents">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("nurse.wc.incidents.report")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              report.mutate();
            }}
          >
            <Field label={t("nurse.wc.incidents.category")} htmlFor="inc-cat">
              <select id="inc-cat" className={selectClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`nurse.wc.incidents.categories.${c}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("nurse.wc.incidents.harm")} htmlFor="inc-harm">
              <select id="inc-harm" className={selectClass} value={form.harm} onChange={(e) => setForm({ ...form, harm: e.target.value })}>
                {HARM.map((h) => (
                  <option key={h} value={h}>
                    {t(`nurse.wc.incidents.harms.${h}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("nurse.wc.incidents.occurredAt")} htmlFor="inc-at">
              <Input id="inc-at" type="datetime-local" value={form.occurredAt} max={new Date().toISOString().slice(0, 16)} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} />
            </Field>
            <div>
              <PatientPicker value={patient} onChange={setPatient} label={t("nurse.wc.incidents.patientOptional")} id="inc-patient" />
            </div>
            <div className="md:col-span-2">
              <Field label={t("nurse.wc.incidents.summary")} htmlFor="inc-sum" hint={t("nurse.wc.incidents.summaryHint")}>
                <Textarea id="inc-sum" required minLength={10} maxLength={2000} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Field label={t("nurse.wc.incidents.immediateAction")} htmlFor="inc-act">
                <Textarea id="inc-act" maxLength={1000} value={form.immediateAction} onChange={(e) => setForm({ ...form, immediateAction: e.target.value })} />
              </Field>
            </div>
            <div className="md:col-span-2">
              <Button type="submit" className="min-h-11" disabled={form.summary.trim().length < 10 || report.isPending}>
                {t("nurse.wc.incidents.submit")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("nurse.wc.incidents.filter")}>
        {["", "OPEN", "UNDER_REVIEW", "CLOSED"].map((s) => (
          <Button key={s || "all"} size="sm" variant={status === s ? "default" : "outline"} className="min-h-10" onClick={() => setStatus(s)} aria-pressed={status === s}>
            {s ? t(`nurse.wc.incidents.status.${s}`) : t("nurse.wc.incidents.all")}
            {s && list.data?.counts?.[s] != null ? ` (${list.data.counts[s]})` : ""}
          </Button>
        ))}
      </div>

      {list.isLoading ? <LoadingBlock /> : list.error ? <ErrorBlock error={list.error} onRetry={() => void list.refetch()} /> : !list.data?.items.length ? <EmptyBlock message={t("nurse.wc.incidents.empty")} /> : (
        <ul className="space-y-3">
          {list.data.items.map((i) => (
            <li key={i.id}>
              <Card>
                <CardContent className="space-y-2 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone={tone(i.status)}>{t(`nurse.wc.incidents.status.${i.status}`)}</StatusPill>
                    <StatusPill tone={harmTone(i.harm)}>{t(`nurse.wc.incidents.harms.${i.harm}`)}</StatusPill>
                    <span className="font-medium">{t(`nurse.wc.incidents.categories.${i.category}`)}</span>
                    <span className="text-xs text-muted-foreground">{fmtDateTime(i.occurredAt)}</span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{i.summary}</p>
                  <Button variant="outline" size="sm" className="min-h-10" onClick={() => setOpen(open === i.id ? null : i.id)} aria-expanded={open === i.id}>
                    {open === i.id ? t("nurse.wc.incidents.hideReview") : t("nurse.wc.incidents.openReview")}
                  </Button>
                  {open === i.id ? <IncidentReview incident={i} /> : null}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function IncidentReview({ incident }: { incident: Incident }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [note, setNote] = useState(incident.reviewNote ?? "");
  const [action, setAction] = useState("");
  const done = () => void qc.invalidateQueries({ queryKey: ["nurse", "incidents"] });
  const call = useMutation({
    mutationFn: (x: { path: string; body?: unknown }) => apiPost(`/api/v1/nurse/incidents/${incident.id}/${x.path}`, x.body ?? {}),
    onSuccess: done,
    onError: (e) => toast.error(errText(e)),
  });
  if (incident.status === "OPEN")
    return (
      <div className="space-y-2 rounded-md bg-muted/40 p-3">
        <p className="text-sm">{t("nurse.wc.incidents.reviewHint")}</p>
        <Button className="min-h-11" onClick={() => call.mutate({ path: "review" })} disabled={call.isPending}>
          {t("nurse.wc.incidents.startReview")}
        </Button>
      </div>
    );
  return (
    <div className="space-y-3 rounded-md bg-muted/40 p-3">
      {incident.immediateAction ? <p className="text-sm"><span className="font-medium">{t("nurse.wc.incidents.immediateAction")}: </span>{incident.immediateAction}</p> : null}
      <Field label={t("nurse.wc.incidents.reviewNote")} htmlFor={`rn-${incident.id}`}>
        <Textarea id={`rn-${incident.id}`} value={note} disabled={incident.status === "CLOSED"} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div>
        <p className="text-sm font-medium">{t("nurse.wc.incidents.actions")}</p>
        <ul className="space-y-1">
          {incident.actions.map((a) => (
            <li key={a.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" id={`ac-${a.id}`} checked={Boolean(a.doneAt)} disabled={Boolean(a.doneAt) || incident.status === "CLOSED"} onChange={() => call.mutate({ path: "review/update", body: { doneActionIds: [a.id] } })} />
              <label htmlFor={`ac-${a.id}`} className={a.doneAt ? "line-through" : ""}>
                {a.text}
              </label>
            </li>
          ))}
        </ul>
      </div>
      {incident.status === "UNDER_REVIEW" ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label={t("nurse.wc.incidents.newAction")} placeholder={t("nurse.wc.incidents.newAction")} value={action} onChange={(e) => setAction(e.target.value)} className="max-w-sm" />
          <Button variant="outline" className="min-h-11" disabled={action.trim().length < 3} onClick={() => { call.mutate({ path: "review/update", body: { reviewNote: note, addActions: [{ text: action }] } }); setAction(""); }}>
            {t("nurse.wc.incidents.addAction")}
          </Button>
          <Button variant="outline" className="min-h-11" onClick={() => call.mutate({ path: "review/update", body: { reviewNote: note } })}>
            {t("nurse.wc.incidents.saveReview")}
          </Button>
          <Button className="min-h-11" onClick={() => call.mutate({ path: "close" })}>
            {t("nurse.wc.incidents.close")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
