import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost, apiPostFormData } from "@/lib/http";
import { Field, selectClass, StatusPill } from "./nurse-shared";
import { currentPosition, fmtDate, fmtDateTime, isGateError, useErrorText } from "./nurse-shared-utils";

type Verification = { status: string; method: string | null; startedAt: string | null; endedAt: string | null; minutes: number | null; confirmedByRole: string | null; confirmedAt: string | null };
const pos = () => currentPosition().catch(() => ({ lat: undefined, lng: undefined }));

/** N03 — visit verification inside the visit: start, end, the patient's or family's confirmation by code or signature. */
export function VerificationCard({ appointmentId }: { appointmentId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const key = ["nurse", "verification", appointmentId];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<Verification | null>(`/api/v1/nurse/visits/${appointmentId}/verification`), retry: false });
  const [codeIn, setCode] = useState("");
  const [sendTo, setSendTo] = useState<"PATIENT" | "FAMILY">("PATIENT");
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const call = useMutation({ mutationFn: async (x: { path: string; body?: unknown }) => apiPost(`/api/v1/nurse/visits/${appointmentId}/verification/${x.path}`, x.body ?? {}), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  const sign = useMutation({
    mutationFn: async () => {
      const blob = await new Promise<Blob | null>((r) => canvas.current?.toBlob(r, "image/png"));
      if (!blob) throw new Error("no signature");
      const fd = new FormData();
      fd.append("file", blob, "signature.png");
      return apiPostFormData(`/api/v1/nurse/visits/${appointmentId}/verification/signature?role=${sendTo}`, fd);
    },
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e)),
  });
  if (q.error && isGateError(q.error)) return null;
  const v = q.data;
  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons !== 1 || !canvas.current) return;
    const r = canvas.current.getBoundingClientRect();
    const c = canvas.current.getContext("2d")!;
    c.fillRect(e.clientX - r.left, e.clientY - r.top, 2.5, 2.5);
  };
  return (
    <Card data-testid="nurse-verification">
      <CardHeader><CardTitle className="text-base">{t("nurse.wc.verify.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {v?.status === "CONFIRMED" ? (
          <p role="status"><StatusPill tone="ok">{t("nurse.wc.verify.confirmed")}</StatusPill> {t(`nurse.wc.verify.by.${v.confirmedByRole ?? "PATIENT"}`)} · {fmtDateTime(v.confirmedAt)} · {t("nurse.wc.verify.minutes", { n: v.minutes ?? 0 })}</p>
        ) : !v?.startedAt ? (
          <Button className="min-h-11" onClick={async () => call.mutate({ path: "start", body: await pos() })}>{t("nurse.wc.verify.start")}</Button>
        ) : !v.endedAt || v.method === null ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("nurse.wc.verify.confirmBy")} htmlFor={`vs-${appointmentId}`}>
              <select id={`vs-${appointmentId}`} className={selectClass} value={sendTo} onChange={(e) => setSendTo(e.target.value as "PATIENT" | "FAMILY")}>
                <option value="PATIENT">{t("nurse.wc.verify.by.PATIENT")}</option>
                <option value="FAMILY">{t("nurse.wc.verify.by.FAMILY")}</option>
              </select>
            </Field>
            <Button className="min-h-11" onClick={async () => call.mutate({ path: "end", body: { ...(await pos()), method: "CODE", sendTo } })}>{t("nurse.wc.verify.endCode")}</Button>
            <Button variant="outline" className="min-h-11" onClick={async () => call.mutate({ path: "end", body: { ...(await pos()), method: "SIGNATURE" } })}>{t("nurse.wc.verify.endSignature")}</Button>
          </div>
        ) : v.method === "CODE" ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); call.mutate({ path: "code", body: { code: codeIn } }); }}>
            <Field label={t("nurse.wc.verify.code")} htmlFor={`vc-${appointmentId}`}><Input id={`vc-${appointmentId}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codeIn} onChange={(e) => setCode(e.target.value)} /></Field>
            <Button type="submit" className="min-h-11" disabled={codeIn.length !== 6}>{t("nurse.wc.verify.confirm")}</Button>
          </form>
        ) : (
          <div className="space-y-2">
            <p>{t("nurse.wc.verify.signHere")}</p>
            <canvas ref={canvas} width={320} height={120} className="w-full max-w-sm touch-none rounded-md border bg-white" onPointerMove={draw} aria-label={t("nurse.wc.verify.signHere")} />
            <Button className="min-h-11" onClick={() => sign.mutate()}>{t("nurse.wc.verify.saveSignature")}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type Template = { id: string; procedure: string; titleEn: string; titleAr: string; itemsJson: { en: string; ar: string }[]; detailFieldsJson: { key: string; en: string; ar: string; kind: string }[]; version: number };

/** N08 — run a published procedure checklist in the visit; shows what is due next for the patient. */
export function ChecklistCard({ patientId, appointmentId }: { patientId: string; appointmentId?: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const errText = useErrorText();
  const tpls = useQuery({ queryKey: ["nurse", "checklists", "published"], queryFn: () => apiGet<{ items: Template[] }>("/api/v1/nurse/checklists/templates?status=PUBLISHED"), retry: false });
  const hist = useQuery({ queryKey: ["nurse", "checklists", patientId], queryFn: () => apiGet<{ due: { template: { titleEn: string; titleAr: string } | null; dueOn: string; overdue: boolean }[] }>(`/api/v1/nurse/patients/${patientId}/checklists`), enabled: tpls.isSuccess });
  const [id, setId] = useState("");
  const [done, setDone] = useState<{ done: boolean; note: string }[]>([]);
  const [details, setDetails] = useState<Record<string, string>>({});
  const tpl = tpls.data?.items.find((x) => x.id === id);
  const run = useMutation({
    mutationFn: () => apiPost("/api/v1/nurse/checklists/runs", { templateId: id, patientId, appointmentId, items: done.map((d) => ({ done: d.done, note: d.note || undefined })), details: Object.fromEntries((tpl?.detailFieldsJson ?? []).map((f) => [f.key, f.kind === "NUMBER" ? Number(details[f.key]) : details[f.key]])), clientRef: crypto.randomUUID() }),
    onSuccess: () => { toast.success(t("nurse.wc.checklist.saved")); setId(""); void qc.invalidateQueries({ queryKey: ["nurse", "checklists", patientId] }); },
    onError: (e) => toast.error(errText(e)),
  });
  if (tpls.error && isGateError(tpls.error)) return null;
  if (!tpls.data?.items.length) return null;
  return (
    <Card data-testid="nurse-checklist">
      <CardHeader><CardTitle className="text-base">{t("nurse.wc.checklist.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {(hist.data?.due ?? []).map((d, i) => <p key={i}><StatusPill tone={d.overdue ? "bad" : "muted"}>{d.overdue ? t("nurse.wc.checklist.overdue") : t("nurse.wc.checklist.due")}</StatusPill> {ar ? d.template?.titleAr : d.template?.titleEn}: {fmtDate(d.dueOn)}</p>)}
        <Field label={t("nurse.wc.checklist.choose")} htmlFor={`ck-${patientId}`}>
          <select id={`ck-${patientId}`} className={selectClass} value={id} onChange={(e) => { setId(e.target.value); const tp = tpls.data!.items.find((x) => x.id === e.target.value); setDone((tp?.itemsJson ?? []).map(() => ({ done: false, note: "" }))); setDetails({}); }}>
            <option value="">—</option>
            {tpls.data.items.map((x) => <option key={x.id} value={x.id}>{ar ? x.titleAr : x.titleEn} (v{x.version})</option>)}
          </select>
        </Field>
        {tpl ? (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run.mutate(); }}>
            {tpl.itemsJson.map((it, k) => (
              <div key={k} className="flex flex-wrap items-center gap-2">
                <input type="checkbox" id={`cki-${k}`} checked={done[k]?.done ?? false} onChange={(e) => setDone(done.map((d, j) => (j === k ? { ...d, done: e.target.checked } : d)))} />
                <label htmlFor={`cki-${k}`} className="flex-1">{ar ? it.ar : it.en}</label>
                {!done[k]?.done ? <Input aria-label={t("nurse.wc.checklist.whyNot")} placeholder={t("nurse.wc.checklist.whyNot")} className="max-w-xs" value={done[k]?.note ?? ""} onChange={(e) => setDone(done.map((d, j) => (j === k ? { ...d, note: e.target.value } : d)))} /> : null}
              </div>
            ))}
            {tpl.detailFieldsJson.map((f) => (
              <Field key={f.key} label={ar ? f.ar : f.en} htmlFor={`ckd-${f.key}`}>
                <Input id={`ckd-${f.key}`} type={f.kind === "NUMBER" ? "number" : f.kind === "DATE" ? "date" : "text"} required value={details[f.key] ?? ""} onChange={(e) => setDetails({ ...details, [f.key]: e.target.value })} />
              </Field>
            ))}
            <Button type="submit" className="min-h-11" disabled={run.isPending}>{t("nurse.wc.checklist.complete")}</Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** N09 — visit plans: pause, resume from a date, extend by weeks or sessions. */
export function VisitPlanControls({ planId, status, kind, onChange }: { planId: string; status: string; kind: string; onChange: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [from, setFrom] = useState("");
  const [n, setN] = useState(1);
  const call = useMutation({
    mutationFn: (x: { path: string; body: unknown }) => apiPost<{ booked?: number; unscheduled?: number }>(`/api/v1/visit-plans/${planId}/${x.path}`, x.body),
    onSuccess: (r) => { if (r.unscheduled) toast.warning(t("nurse.wc.plan.unscheduled", { n: r.unscheduled })); else toast.success(t("nurse.wc.plan.done")); onChange(); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <div className="flex flex-wrap items-end gap-2" data-testid="visit-plan-controls">
      {status === "ACTIVE" ? <Button variant="outline" className="min-h-11" onClick={() => call.mutate({ path: "pause", body: {} })}>{t("nurse.wc.plan.pause")}</Button> : null}
      {status === "PAUSED" ? (
        <>
          <Field label={t("nurse.wc.plan.resumeFrom")} htmlFor={`vp-from-${planId}`}><Input id={`vp-from-${planId}`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Button className="min-h-11" disabled={!from} onClick={() => call.mutate({ path: "resume", body: { startDate: from } })}>{t("nurse.wc.plan.resume")}</Button>
        </>
      ) : null}
      {status === "ACTIVE" && kind !== "MONTHLY" ? (
        <>
          <Field label={kind === "WEEKS" ? t("nurse.wc.plan.moreWeeks") : t("nurse.wc.plan.moreSessions")} htmlFor={`vp-n-${planId}`}><Input id={`vp-n-${planId}`} type="number" min={1} max={kind === "WEEKS" ? 3 : 30} value={n} onChange={(e) => setN(Number(e.target.value))} /></Field>
          <Button variant="outline" className="min-h-11" onClick={() => call.mutate({ path: "extend", body: kind === "WEEKS" ? { weeks: n } : { sessions: n } })}>{t("nurse.wc.plan.extend")}</Button>
        </>
      ) : null}
    </div>
  );
}
