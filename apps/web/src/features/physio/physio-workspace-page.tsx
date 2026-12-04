import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiDownload, apiGet, apiPost, apiPut } from "@/lib/http";
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "../nurse/nurse-shared";
import { errorBody, errorCode, fmtDate, useErrorText } from "../nurse/nurse-shared-utils";
import { InstrumentForm, pick, type InstrumentView } from "../wc-shared/instrument-form";
import { TrendChart } from "../wc-shared/trend-chart";
import { BodyChart, type BodyMark } from "./body-chart";
import { usePhysioWorkspace, type Episode, type Plan } from "./physio-api";

/** T01 — physiotherapy workspace: the whole episode in the browser (referral, assessment with body chart, plan, sessions, outcomes, programme, discharge). */
export function PhysioWorkspacePage() {
  const { t } = useTranslation();
  const ws = usePhysioWorkspace();
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  if (ws.isLoading) return <LoadingBlock />;
  if (!ws.data?.enabled) return <PageShell title={t("physio.title")}><EmptyBlock message={t("physio.notEnabled")} /></PageShell>;
  return (
    <PageShell
      title={t("physio.title")}
      subtitle={t("physio.subtitle")}
      testId="physio-workspace"
      actions={
        <div className="flex flex-wrap gap-2">
          {ws.data.features.hepApp ? <Button asChild variant="outline" className="min-h-11"><Link to="/physio/exercises">{t("physio.nav.exercises")}</Link></Button> : null}
          {ws.data.features.groups ? <Button asChild variant="outline" className="min-h-11"><Link to="/physio/groups">{t("physio.nav.groups")}</Link></Button> : null}
        </div>
      }
    >
      {!ws.data.templateLive ? <p role="status" className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">{t("physio.templateNotLive")}</p> : null}
      <PatientPicker value={patient} onChange={(p) => { setPatient(p); setPlanId(null); }} id="physio-patient" />
      {patient ? <Episodes patientId={patient.id} planId={planId} onPick={setPlanId} /> : null}
    </PageShell>
  );
}

function Episodes({ patientId, planId, onPick }: { patientId: string; planId: string | null; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["physio", "episodes", patientId], queryFn: () => apiGet<{ plans: Plan[] }>(`/api/v1/clinical/physio/wc/patients/${patientId}/episodes`) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="list" aria-label={t("physio.episodes")}>
        {q.data!.plans.map((p) => (
          <Button key={p.id} role="listitem" variant={planId === p.id ? "default" : "outline"} className="min-h-11" onClick={() => onPick(p.id)} aria-pressed={planId === p.id}>
            {fmtDate(p.createdAt)} · {t(`physio.planStatus.${p.status}`)} · {t("physio.sessionsOf", { done: p.sessionsCompleted, total: p.sessionCount })}
          </Button>
        ))}
      </div>
      {planId ? <EpisodeView planId={planId} patientId={patientId} /> : <NewEpisode patientId={patientId} onCreated={onPick} />}
    </div>
  );
}

function NewEpisode({ patientId, onCreated }: { patientId: string; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [f, setF] = useState({ doctor: "", diagnosis: "", complaint: "", painNrs: "5", goal: "", sessions: "10", perWeek: "2" });
  const [chart, setChart] = useState<BodyMark[]>([]);
  const create = useMutation({
    mutationFn: async () => {
      const ref = await apiPost<{ id: string }>("/api/v1/clinical/physio/referrals", { patientId, source: "ATTACHED_DOCUMENT", referringDoctorName: f.doctor, diagnosis: f.diagnosis || undefined });
      const a = await apiPost<{ id: string }>("/api/v1/clinical/physio/assessments", { patientId, complaint: f.complaint, painNrs: Number(f.painNrs), functionalGoals: [{ text: f.goal }] });
      if (chart.length) await apiPut(`/api/v1/clinical/physio/wc/assessments/${a.id}/body-chart`, { marks: chart });
      return apiPost<{ id: string }>("/api/v1/clinical/physio/plans", { patientId, referralId: ref.id, assessmentId: a.id, sessionCount: Number(f.sessions), frequencyPerWeek: Number(f.perWeek) });
    },
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ["physio", "episodes", patientId] });
      onCreated(p.id);
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{t("physio.newEpisode")}</CardTitle></CardHeader>
      <CardContent>
        <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label={t("physio.referringDoctor")} htmlFor="pe-doc"><Input id="pe-doc" required value={f.doctor} onChange={(e) => setF({ ...f, doctor: e.target.value })} /></Field>
          <Field label={t("physio.diagnosis")} htmlFor="pe-dx"><Input id="pe-dx" value={f.diagnosis} onChange={(e) => setF({ ...f, diagnosis: e.target.value })} /></Field>
          <Field label={t("physio.complaint")} htmlFor="pe-cc"><Input id="pe-cc" required value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} /></Field>
          <Field label={t("physio.painNrs")} htmlFor="pe-pain"><Input id="pe-pain" type="number" min={0} max={10} required value={f.painNrs} onChange={(e) => setF({ ...f, painNrs: e.target.value })} /></Field>
          <div className="md:col-span-2"><Field label={t("physio.goal")} htmlFor="pe-goal"><Input id="pe-goal" required value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} /></Field></div>
          <div className="md:col-span-2"><p className="mb-2 text-sm font-medium">{t("physio.body.title")}</p><BodyChart value={chart} onChange={setChart} /></div>
          <Field label={t("physio.sessionCount")} htmlFor="pe-n"><Input id="pe-n" type="number" min={1} max={60} value={f.sessions} onChange={(e) => setF({ ...f, sessions: e.target.value })} /></Field>
          <Field label={t("physio.perWeek")} htmlFor="pe-w"><Input id="pe-w" type="number" min={1} max={14} value={f.perWeek} onChange={(e) => setF({ ...f, perWeek: e.target.value })} /></Field>
          <div className="md:col-span-2"><Button type="submit" className="min-h-11" disabled={create.isPending}>{t("physio.startEpisode")}</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

function EpisodeView({ planId, patientId }: { planId: string; patientId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const ws = usePhysioWorkspace();
  const key = ["physio", "episode", planId];
  const ep = useQuery({ queryKey: key, queryFn: () => apiGet<Episode>(`/api/v1/clinical/physio/wc/plans/${planId}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["physio", "episodes", patientId] });
  };
  const [note, setNote] = useState({ subjective: "", intervention: "", response: "", nextPlan: "", pain: "" });
  const [overCap, setOverCap] = useState<string | null>(null);
  const addNote = useMutation({
    mutationFn: (ack: boolean) => apiPost(`/api/v1/clinical/physio/plans/${planId}/progress-notes`, { subjective: note.subjective, intervention: note.intervention, response: note.response, nextPlan: note.nextPlan, acknowledgeOverCap: ack || undefined, outcomes: note.pain !== "" ? [{ kind: "PAIN_NRS", label: "pain", value: Number(note.pain), unit: "0-10" }] : [] }),
    onSuccess: () => { setNote({ subjective: "", intervention: "", response: "", nextPlan: "", pain: "" }); setOverCap(null); refresh(); },
    onError: (e) => {
      if (errorCode(e) === "AUTHORISED_SESSIONS_EXCEEDED") setOverCap(String(errorBody<{ message?: string }>(e)?.message ?? ""));
      else toast.error(errText(e));
    },
  });
  const [summary, setSummary] = useState("");
  const discharge = useMutation({ mutationFn: () => apiPost(`/api/v1/clinical/physio/plans/${planId}/discharge`, { summary }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  if (ep.isLoading) return <LoadingBlock />;
  if (ep.error) return <ErrorBlock error={ep.error} onRetry={() => void ep.refetch()} />;
  const e = ep.data!;
  const active = e.plan.status === "ACTIVE";
  const pain = e.points.filter((p) => p.kind === "PAIN_NRS");
  return (
    <div className="space-y-4" data-testid="physio-episode">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-4 text-sm">
          <StatusPill tone={active ? "warn" : "ok"}>{t(`physio.planStatus.${e.plan.status}`)}</StatusPill>
          <span>{t("physio.sessionsOf", { done: e.plan.sessionsCompleted, total: e.plan.sessionCount })}</span>
          {e.authorisation ? <span>{t("physio.auth.summary", { payer: e.authorisation.payerName, used: e.authorisation.used, total: e.authorisation.authorisedSessions })}</span> : null}
          {e.referral ? <span className="text-muted-foreground">{t("physio.referredBy", { name: e.referral.referringDoctorName ?? "—" })}</span> : null}
        </CardContent>
      </Card>

      {e.assessment ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("physio.assessment")}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>{e.assessment.complaint} · {t("physio.painNrs")}: {e.assessment.painNrs}/10</p>
            <BodyChart value={e.assessment.bodyChart as BodyMark[]} readOnly />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader><CardTitle className="text-base">{t("physio.sessions")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {pain.length ? <TrendChart label={t("physio.painTrend")} unit="0-10" min={0} max={10} points={pain.map((p) => ({ at: p.at, value: p.value }))} /> : null}
          <ol className="space-y-2 text-sm">
            {e.notes.map((n) => (
              <li key={n.id} className="rounded-md border p-2">
                <p className="font-medium">{t("physio.sessionN", { n: n.sessionNo })} · {fmtDate(n.createdAt)}</p>
                <p>{n.subjective}</p>
                <p className="text-muted-foreground">{n.intervention}{n.response ? ` · ${n.response}` : ""}</p>
              </li>
            ))}
          </ol>
          {active ? (
            <form className="grid gap-2 md:grid-cols-2" onSubmit={(ev) => { ev.preventDefault(); addNote.mutate(false); }}>
              <Field label={t("physio.note.subjective")} htmlFor="pn-s"><Textarea id="pn-s" value={note.subjective} onChange={(x) => setNote({ ...note, subjective: x.target.value })} /></Field>
              <Field label={t("physio.note.intervention")} htmlFor="pn-i"><Textarea id="pn-i" value={note.intervention} onChange={(x) => setNote({ ...note, intervention: x.target.value })} /></Field>
              <Field label={t("physio.note.response")} htmlFor="pn-r"><Input id="pn-r" value={note.response} onChange={(x) => setNote({ ...note, response: x.target.value })} /></Field>
              <Field label={t("physio.painNrs")} htmlFor="pn-p"><Input id="pn-p" type="number" min={0} max={10} value={note.pain} onChange={(x) => setNote({ ...note, pain: x.target.value })} /></Field>
              {overCap ? (
                <div role="alert" className="space-y-2 rounded-md border border-amber-500 bg-amber-500/10 p-3 text-sm md:col-span-2">
                  <p>{t("physio.auth.overCap")} {overCap}</p>
                  <Button type="button" className="min-h-11" onClick={() => addNote.mutate(true)}>{t("physio.auth.continueSelfPay")}</Button>
                </div>
              ) : null}
              <div className="md:col-span-2"><Button type="submit" className="min-h-11" disabled={addNote.isPending || !note.subjective.trim()}>{t("physio.note.add")}</Button></div>
            </form>
          ) : null}
        </CardContent>
      </Card>

      {ws.data?.features.outcomes ? <OutcomesCard patientId={patientId} planId={planId} outcomes={e.outcomes} onChange={refresh} /> : null}
      {ws.data?.features.hepApp ? <ProgrammeCard plan={e.plan} adherence={e.adherence} onChange={refresh} /> : null}
      {ws.data?.features.insurance && active ? <AuthorisationCard planId={planId} onChange={refresh} /> : null}

      <Card>
        <CardHeader><CardTitle className="text-base">{t("physio.discharge.title")}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {active ? (
            <form className="space-y-2" onSubmit={(ev) => { ev.preventDefault(); discharge.mutate(); }}>
              <Field label={t("physio.discharge.summary")} htmlFor="dc-sum"><Textarea id="dc-sum" required value={summary} onChange={(x) => setSummary(x.target.value)} /></Field>
              <Button type="submit" className="min-h-11" disabled={!summary.trim() || discharge.isPending}>{t("physio.discharge.submit")}</Button>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button asChild className="min-h-11"><Link to={`/physio/plans/${planId}/letter`}>{t("physio.discharge.letter")}</Link></Button>
              <Button variant="outline" className="min-h-11" onClick={() => void apiDownload(`/api/v1/clinical/physio/wc/plans/${planId}/discharge-letter.pdf`, `discharge-${planId}.pdf`).catch((err) => toast.error(errText(err)))}>{t("physio.discharge.pdf")}</Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function OutcomesCard({ patientId, planId, outcomes, onChange }: { patientId: string; planId: string; outcomes: Episode["outcomes"]; onChange: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const errText = useErrorText();
  const [code, setCode] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const cat = useQuery({ queryKey: ["physio", "instruments"], queryFn: () => apiGet<{ items: InstrumentView[] }>("/api/v1/clinical/physio/wc/outcomes/instruments") });
  const record = useMutation({ mutationFn: (answers: unknown) => apiPost("/api/v1/clinical/physio/wc/outcomes", { patientId, planId, instrument: code, answers }), onSuccess: () => { setCode(""); onChange(); }, onError: (e) => toast.error(errText(e)) });
  const invite = useMutation({ mutationFn: () => apiPost<{ path: string }>("/api/v1/clinical/physio/wc/outcomes/invites", { patientId, planId, instrument: code }), onSuccess: (r) => setLink(`${window.location.origin}${r.path}`), onError: (e) => toast.error(errText(e)) });
  const inst = cat.data?.items.find((i) => i.code === code);
  return (
    <Card data-testid="physio-outcomes">
      <CardHeader><CardTitle className="text-base">{t("physio.outcomes.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {outcomes.items.map((o) => (
          <div key={o.instrument}>
            <p className="text-sm font-medium">{lang.startsWith("ar") ? o.nameAr : o.nameEn}: {o.baseline} → {o.latest} ({o.improvement >= 0 ? t("physio.outcomes.better", { n: o.improvement }) : t("physio.outcomes.worse", { n: Math.abs(o.improvement) })})</p>
            {o.points.length > 1 ? <TrendChart label={lang.startsWith("ar") ? o.nameAr : o.nameEn} points={o.points.map((p) => ({ at: p.at, value: p.score }))} /> : null}
          </div>
        ))}
        <Field label={t("physio.outcomes.choose")} htmlFor="po-inst">
          <select id="po-inst" className={selectClass} value={code} onChange={(e) => { setCode(e.target.value); setLink(null); }}>
            <option value="">—</option>
            {(cat.data?.items ?? []).map((i) => <option key={i.code} value={i.code} disabled={!i.usable}>{pick(i.name, lang)}{i.usable ? "" : ` (${t("physio.outcomes.licencePending")})`}</option>)}
          </select>
        </Field>
        {inst ? (
          <>
            <InstrumentForm key={inst.code} inst={inst} onSubmit={(a) => record.mutate(a)} submitting={record.isPending} idPrefix="pout" />
            {inst.selfCompletable ? <Button variant="outline" className="min-h-11" onClick={() => invite.mutate()}>{t("physio.outcomes.sendLink")}</Button> : null}
            {link ? (
              <p className="text-sm" aria-live="polite">
                {t("physio.outcomes.linkReady")} <code className="break-all">{link}</code>{" "}
                <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast.success(t("physio.copied")))}>{t("physio.copy")}</Button>
              </p>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ProgrammeCard({ plan, adherence, onChange }: { plan: Plan; adherence: Episode["adherence"]; onChange: () => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const errText = useErrorText();
  const lib = useQuery({ queryKey: ["physio", "library"], queryFn: () => apiGet<{ items: { id: string; nameEn: string; nameAr: string; defaultSets: number; defaultReps: number }[] }>("/api/v1/clinical/physio/wc/exercises") });
  const [picked, setPicked] = useState<string[]>(() => plan.homeProgramme.map((e) => e.libraryItemId).filter(Boolean) as string[]);
  const save = useMutation({ mutationFn: () => apiPut(`/api/v1/clinical/physio/wc/plans/${plan.id}/home-programme`, { items: picked.map((id) => ({ libraryItemId: id })) }), onSuccess: () => { toast.success(t("physio.hep.saved")); onChange(); }, onError: (e) => toast.error(errText(e)) });
  const share = useMutation({ mutationFn: () => apiPost(`/api/v1/clinical/physio/plans/${plan.id}/home-programme/share`, {}), onSuccess: () => toast.success(t("physio.hep.shared")), onError: (e) => toast.error(errText(e)) });
  return (
    <Card data-testid="physio-hep">
      <CardHeader><CardTitle className="text-base">{t("physio.hep.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {adherence.exercises.length ? (
          <div>
            <p className="text-sm font-medium">{t("physio.hep.adherence", { pct: adherence.overallPct, days: adherence.windowDays })}</p>
            <ul className="text-sm">{adherence.exercises.map((x) => <li key={x.ref}>{ar ? x.nameAr : x.nameEn}: {t("physio.hep.daysDone", { n: x.daysDone, days: adherence.windowDays })}</li>)}</ul>
          </div>
        ) : null}
        {plan.status === "ACTIVE" ? (
          <>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("physio.hep.pick")}</legend>
              {(lib.data?.items ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("physio.hep.libraryEmpty")} <Link className="underline" to="/physio/exercises">{t("physio.nav.exercises")}</Link></p> : null}
              {(lib.data?.items ?? []).map((x) => (
                <label key={x.id} className="flex min-h-10 items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(x.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, x.id] : picked.filter((p) => p !== x.id))} />
                  {ar ? x.nameAr : x.nameEn} · {x.defaultSets}×{x.defaultReps}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" disabled={!picked.length || save.isPending} onClick={() => save.mutate()}>{t("physio.hep.save")}</Button>
              <Button variant="outline" className="min-h-11" disabled={!plan.homeProgramme.length || share.isPending} onClick={() => share.mutate()}>{t("physio.hep.share")}</Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AuthorisationCard({ planId, onChange }: { planId: string; onChange: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [f, setF] = useState({ payerName: "", authRef: "", authorisedSessions: "" });
  const add = useMutation({ mutationFn: () => apiPost(`/api/v1/clinical/physio/wc/plans/${planId}/authorisations`, { ...f, authorisedSessions: Number(f.authorisedSessions) }), onSuccess: () => { setF({ payerName: "", authRef: "", authorisedSessions: "" }); onChange(); }, onError: (e) => toast.error(errText(e)) });
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{t("physio.auth.title")}</CardTitle></CardHeader>
      <CardContent>
        <form className="grid gap-2 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label={t("physio.auth.payer")} htmlFor="au-p"><Input id="au-p" required value={f.payerName} onChange={(e) => setF({ ...f, payerName: e.target.value })} /></Field>
          <Field label={t("physio.auth.ref")} htmlFor="au-r"><Input id="au-r" required value={f.authRef} onChange={(e) => setF({ ...f, authRef: e.target.value })} /></Field>
          <Field label={t("physio.auth.sessions")} htmlFor="au-n"><Input id="au-n" type="number" min={1} max={100} required value={f.authorisedSessions} onChange={(e) => setF({ ...f, authorisedSessions: e.target.value })} /></Field>
          <div className="flex items-end"><Button type="submit" className="min-h-11" disabled={add.isPending}>{t("physio.auth.add")}</Button></div>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">{t("physio.auth.manualOnly")}</p>
      </CardContent>
    </Card>
  );
}
