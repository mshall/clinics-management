import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiGet, apiPost } from "@/lib/http";
import { InstrumentForm, pick, type Answers, type InstrumentView, type Lang } from "../wc-shared/instrument-form";
import { TrendChart } from "../wc-shared/trend-chart";
import { Field, selectClass, StatusPill } from "./nurse-shared";
import { isGateError, useErrorText } from "./nurse-shared-utils";

type Trigger = { level: "PROMPT" | "CRITICAL"; code: string; message: Lang; tasks: { code: string; title: Lang }[] };
type Assessment = { id: string; instrument: string; instrumentName: Lang | null; score: number; band: string; bandLabel: Lang | null; triggers: Trigger[]; critical: boolean; escalationAction: string | null; assessedAt: string };
type Task = { id: string; code: string; title: Lang; frequency: Lang | null; status: string };
const ESCALATIONS = ["CALLED_DOCTOR", "CALLED_123", "MONITORING", "OTHER"] as const;

/** N01 — scored nursing assessments inside the visit: pick a scale, answer, see the score and band; prompts add care tasks; a critical prompt needs an escalation. */
export function AssessmentPanel({ patientId, appointmentId, locked }: { patientId: string; appointmentId?: string; locked?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const errText = useErrorText();
  const [code, setCode] = useState("");
  const [last, setLast] = useState<Assessment | null>(null);
  const cat = useQuery({ queryKey: ["nurse", "instruments"], queryFn: () => apiGet<{ items: InstrumentView[] }>("/api/v1/nurse/assessments/instruments"), retry: false });
  const history = useQuery({ queryKey: ["nurse", "assessments", patientId], queryFn: () => apiGet<{ items: Assessment[]; trend: Record<string, { at: string; score: number }[]> }>(`/api/v1/nurse/patients/${patientId}/assessments`), enabled: cat.isSuccess });
  const tasks = useQuery({ queryKey: ["nurse", "care-tasks", patientId], queryFn: () => apiGet<{ items: Task[] }>(`/api/v1/nurse/patients/${patientId}/care-tasks`), enabled: cat.isSuccess });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["nurse", "assessments", patientId] });
    void qc.invalidateQueries({ queryKey: ["nurse", "care-tasks", patientId] });
  };
  const record = useMutation({
    mutationFn: (answers: Answers) => apiPost<Assessment>("/api/v1/nurse/assessments", { patientId, appointmentId, instrument: code, answers, clientRef: crypto.randomUUID() }),
    onSuccess: (a) => {
      setLast(a);
      setCode("");
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const escalate = useMutation({
    mutationFn: (x: { id: string; action: string }) => apiPost<Assessment>(`/api/v1/nurse/assessments/${x.id}/escalation`, { action: x.action }),
    onSuccess: (a) => {
      setLast(a);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const closeTask = useMutation({ mutationFn: (id: string) => apiPost(`/api/v1/nurse/care-tasks/${id}/close`, { status: "DONE" }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  if (cat.error && isGateError(cat.error)) return null; // nurse.assessments OFF for this organisation: free-text assessment only
  const inst = cat.data?.items.find((i) => i.code === code);
  const openCritical = (history.data?.items ?? []).filter((a) => a.critical && !a.escalationAction);
  return (
    <Card data-testid="nurse-assessments">
      <CardHeader>
        <CardTitle className="text-base">{t("nurse.wc.assess.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {openCritical.map((a) => (
          <div key={a.id} role="alert" className="space-y-2 rounded-md border border-destructive bg-destructive/10 p-3">
            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4" aria-hidden />{pick(a.triggers.find((x) => x.level === "CRITICAL")?.message, lang)}</p>
            <div className="flex flex-wrap gap-2">
              {ESCALATIONS.map((x) => (
                <Button key={x} size="sm" variant={x === "CALLED_123" ? "destructive" : "outline"} className="min-h-11" onClick={() => escalate.mutate({ id: a.id, action: x })}>
                  {t(`nurse.escalation.actions.${x}`)}
                </Button>
              ))}
            </div>
          </div>
        ))}
        {!locked ? (
          <Field label={t("nurse.wc.assess.choose")} htmlFor="assess-inst">
            <select id="assess-inst" className={selectClass} value={code} onChange={(e) => { setCode(e.target.value); setLast(null); }}>
              <option value="">{t("nurse.wc.assess.choosePlaceholder")}</option>
              {(cat.data?.items ?? []).map((i) => (
                <option key={i.code} value={i.code} disabled={!i.usable}>
                  {pick(i.name, lang)}{i.usable ? "" : ` (${t("nurse.wc.assess.licencePending")})`}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {inst ? <InstrumentForm key={inst.code} inst={inst} submitting={record.isPending} onSubmit={(a) => record.mutate(a)} submitLabel={t("nurse.wc.assess.score")} idPrefix="nassess" /> : null}
        {last ? (
          <div className="rounded-md border p-3" aria-live="polite" data-testid="assess-result">
            <p className="font-medium">
              {pick(last.instrumentName, lang)}: {last.score} · {pick(last.bandLabel, lang)}
            </p>
            {last.triggers.map((tr) => (
              <p key={tr.code} className="text-sm">
                <StatusPill tone={tr.level === "CRITICAL" ? "bad" : "warn"}>{tr.level === "CRITICAL" ? t("nurse.wc.assess.critical") : t("nurse.wc.assess.prompt")}</StatusPill> {pick(tr.message, lang)}
              </p>
            ))}
          </div>
        ) : null}
        {(tasks.data?.items ?? []).length ? (
          <div>
            <p className="text-sm font-medium">{t("nurse.wc.assess.tasks")}</p>
            <ul className="space-y-1">
              {tasks.data!.items.map((tk) => (
                <li key={tk.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" id={`tk-${tk.id}`} onChange={() => closeTask.mutate(tk.id)} />
                  <label htmlFor={`tk-${tk.id}`}>
                    {pick(tk.title, lang)}
                    {tk.frequency ? ` · ${pick(tk.frequency, lang)}` : ""}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {Object.entries(history.data?.trend ?? {}).filter(([, pts]) => pts.length > 1).map(([codeKey, pts]) => (
          <TrendChart key={codeKey} label={pick(cat.data?.items.find((i) => i.code === codeKey)?.name, lang) || codeKey} points={pts.map((p) => ({ at: p.at, value: p.score }))} />
        ))}
      </CardContent>
    </Card>
  );
}
