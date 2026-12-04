import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost, apiPostFormData } from "@/lib/http";
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "../nurse/nurse-shared";
import { fmtDate, fmtDateTime, useClinics, useErrorText } from "../nurse/nurse-shared-utils";
import { BODY_REGIONS } from "./body-chart";

type LibItem = { id: string; nameEn: string; nameAr: string; instructionsEn: string; instructionsAr: string; bodyRegion: string; defaultSets: number; defaultReps: number; defaultHoldSeconds: number | null; active: boolean; media: { key: string; contentType: string }[] };

/** T03 — the clinic's exercise library: bilingual name and instructions, sets and reps, images or short videos stored outside the database. */
export function ExerciseLibraryPage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const errText = useErrorText();
  const [region, setRegion] = useState("");
  const list = useQuery({ queryKey: ["physio", "library", region], queryFn: () => apiGet<{ items: LibItem[] }>(`/api/v1/clinical/physio/wc/exercises?all=1${region ? `&region=${region}` : ""}`) });
  const empty = { nameEn: "", nameAr: "", instructionsEn: "", instructionsAr: "", bodyRegion: "KNEE", defaultSets: "3", defaultReps: "10" };
  const [f, setF] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const create = useMutation({
    mutationFn: async () => {
      const item = await apiPost<LibItem>("/api/v1/clinical/physio/wc/exercises", { ...f, defaultSets: Number(f.defaultSets), defaultReps: Number(f.defaultReps) });
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        await apiPostFormData(`/api/v1/clinical/physio/wc/exercises/${item.id}/media?kind=${file.type.startsWith("video/") ? "video" : "image"}`, fd);
      }
    },
    onSuccess: () => { setF(empty); setFile(null); void qc.invalidateQueries({ queryKey: ["physio", "library"] }); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <PageShell title={t("physio.library.title")} subtitle={t("physio.library.subtitle")} testId="physio-library">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("physio.library.add")}</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Field label={t("physio.library.nameEn")} htmlFor="ex-ne"><Input id="ex-ne" required dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} /></Field>
            <Field label={t("physio.library.nameAr")} htmlFor="ex-na"><Input id="ex-na" required dir="rtl" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} /></Field>
            <Field label={t("physio.library.instructionsEn")} htmlFor="ex-ie"><Textarea id="ex-ie" required dir="ltr" value={f.instructionsEn} onChange={(e) => setF({ ...f, instructionsEn: e.target.value })} /></Field>
            <Field label={t("physio.library.instructionsAr")} htmlFor="ex-ia"><Textarea id="ex-ia" required dir="rtl" value={f.instructionsAr} onChange={(e) => setF({ ...f, instructionsAr: e.target.value })} /></Field>
            <Field label={t("physio.body.regionLabel")} htmlFor="ex-r"><select id="ex-r" className={selectClass} value={f.bodyRegion} onChange={(e) => setF({ ...f, bodyRegion: e.target.value })}>{BODY_REGIONS.map((r) => <option key={r} value={r}>{t(`physio.body.region.${r}`)}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("physio.library.sets")} htmlFor="ex-s"><Input id="ex-s" type="number" min={1} max={20} value={f.defaultSets} onChange={(e) => setF({ ...f, defaultSets: e.target.value })} /></Field>
              <Field label={t("physio.library.reps")} htmlFor="ex-p"><Input id="ex-p" type="number" min={1} max={200} value={f.defaultReps} onChange={(e) => setF({ ...f, defaultReps: e.target.value })} /></Field>
            </div>
            <Field label={t("physio.library.media")} htmlFor="ex-m" hint={t("physio.library.mediaHint")}><Input id="ex-m" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <div className="md:col-span-2"><Button type="submit" className="min-h-11" disabled={create.isPending}>{t("physio.library.save")}</Button></div>
          </form>
        </CardContent>
      </Card>
      <Field label={t("physio.library.filter")} htmlFor="ex-f"><select id="ex-f" className={selectClass} value={region} onChange={(e) => setRegion(e.target.value)}><option value="">{t("physio.library.allRegions")}</option>{BODY_REGIONS.map((r) => <option key={r} value={r}>{t(`physio.body.region.${r}`)}</option>)}</select></Field>
      {list.isLoading ? <LoadingBlock /> : list.error ? <ErrorBlock error={list.error} /> : !list.data?.items.length ? <EmptyBlock message={t("physio.library.empty")} /> : (
        <ul className="grid gap-3 md:grid-cols-2">
          {list.data.items.map((x) => (
            <li key={x.id}>
              <Card><CardContent className="space-y-1 pt-4 text-sm">
                <p className="font-medium">{ar ? x.nameAr : x.nameEn} <StatusPill tone="muted">{t(`physio.body.region.${x.bodyRegion}`)}</StatusPill></p>
                <p>{ar ? x.instructionsAr : x.instructionsEn}</p>
                <p className="text-muted-foreground">{x.defaultSets} × {x.defaultReps}{x.media.length ? ` · ${t("physio.library.hasMedia", { n: x.media.length })}` : ""}</p>
              </CardContent></Card>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

type Group = { id: string; title: string; startsAt: string; endsAt: string; capacity: number; seatsTaken: number; seatsLeft: number; status: string; seats: { patientId: string; status: string }[]; waitlist: { patientId: string; position: number }[] };

/** T05 — group classes: capacity, bookings, waitlist in order, a cancellation promotes the first waiting patient. */
export function GroupClassesPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const clinics = useClinics();
  const list = useQuery({ queryKey: ["physio", "groups"], queryFn: () => apiGet<{ items: Group[] }>("/api/v1/clinical/physio/wc/groups") });
  const team = useQuery({ queryKey: ["physio", "team"], queryFn: () => apiGet<{ items: { id: string; displayName: string }[] }>("/api/v1/users?page=1&pageSize=100").then((r) => r.items) });
  const [f, setF] = useState({ title: "", startsAt: "", minutes: "60", capacity: "6", clinicianId: "" });
  const create = useMutation({
    mutationFn: () => {
      const start = new Date(f.startsAt);
      return apiPost("/api/v1/clinical/physio/wc/groups", { clinicId: clinics.data?.[0]?.id, clinicianId: f.clinicianId, title: f.title, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + Number(f.minutes) * 60_000).toISOString(), capacity: Number(f.capacity) });
    },
    onSuccess: () => { setF({ ...f, title: "" }); void qc.invalidateQueries({ queryKey: ["physio", "groups"] }); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <PageShell title={t("physio.groups.title")} subtitle={t("physio.groups.subtitle")} testId="physio-groups">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("physio.groups.new")}</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3 md:grid-cols-5" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Field label={t("physio.groups.name")} htmlFor="g-t"><Input id="g-t" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <Field label={t("physio.groups.startsAt")} htmlFor="g-s"><Input id="g-s" type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
            <Field label={t("physio.groups.minutes")} htmlFor="g-m"><Input id="g-m" type="number" min={15} max={240} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></Field>
            <Field label={t("physio.groups.capacity")} htmlFor="g-c"><Input id="g-c" type="number" min={2} max={40} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
            <Field label={t("physio.groups.clinician")} htmlFor="g-cl"><select id="g-cl" className={selectClass} required value={f.clinicianId} onChange={(e) => setF({ ...f, clinicianId: e.target.value })}><option value="">—</option>{(team.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
            <div className="md:col-span-5"><Button type="submit" className="min-h-11" disabled={create.isPending || !f.clinicianId}>{t("physio.groups.create")}</Button></div>
          </form>
        </CardContent>
      </Card>
      {list.isLoading ? <LoadingBlock /> : list.error ? <ErrorBlock error={list.error} /> : !list.data?.items.length ? <EmptyBlock message={t("physio.groups.empty")} /> : list.data.items.map((g) => <GroupCard key={g.id} g={g} />)}
    </PageShell>
  );
}

function GroupCard({ g }: { g: Group }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const book = useMutation({ mutationFn: () => apiPost<{ status: string }>(`/api/v1/clinical/physio/wc/groups/${g.id}/seats`, { patientId: patient!.id }), onSuccess: (r) => { toast.success(t(`physio.groups.booked.${r.status}`)); setPatient(null); void qc.invalidateQueries({ queryKey: ["physio", "groups"] }); }, onError: (e) => toast.error(errText(e)) });
  const cancel = useMutation({ mutationFn: (patientId: string) => apiPost(`/api/v1/clinical/physio/wc/groups/${g.id}/seats/cancel`, { patientId }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["physio", "groups"] }), onError: (e) => toast.error(errText(e)) });
  return (
    <Card data-testid="group-card">
      <CardHeader><CardTitle className="flex flex-wrap items-center gap-2 text-base">{g.title} · {fmtDateTime(g.startsAt)} <StatusPill tone={g.seatsLeft ? "ok" : "warn"}>{t("physio.groups.seats", { taken: g.seatsTaken, cap: g.capacity })}</StatusPill></CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <ul>{g.seats.filter((s) => s.status === "BOOKED").map((s) => <li key={s.patientId} className="flex items-center gap-2">{s.patientId.slice(-6)} <Button size="sm" variant="ghost" className="min-h-10" onClick={() => cancel.mutate(s.patientId)}>{t("physio.groups.cancel")}</Button></li>)}</ul>
        {g.waitlist.length ? <p>{t("physio.groups.waitlist", { n: g.waitlist.length })}</p> : null}
        {g.status === "SCHEDULED" ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-64 flex-1"><PatientPicker value={patient} onChange={setPatient} id={`gp-${g.id}`} /></div>
            <Button className="min-h-11" disabled={!patient || book.isPending} onClick={() => book.mutate()}>{g.seatsLeft ? t("physio.groups.book") : t("physio.groups.joinWaitlist")}</Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

type Letter = { clinic: { nameEn: string; nameAr: string | null } | null; clinicianName: string | null; patient: { nameEn: string; nameAr: string | null } | null; referrer: { name: string | null; diagnosis: string | null } | null; startedAt: string; dischargedAt: string | null; sessions: { planned: number; completed: number }; pain: { first: number; last: number } | null; outcomes: { instrument: string; nameEn: string; nameAr: string; baseline: number; latest: number; improvement: number }[]; summary: string | null; homeProgramme: { nameEn: string; nameAr: string; sets: number | null; reps: number | null }[] };

/** T06 — discharge letter print view (any language; the browser's print-to-PDF keeps Arabic shaping). The server PDF is Arabic-only until the S17 font. */
export function DischargeLetterPage() {
  const { planId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const q = useQuery({ queryKey: ["physio", "letter", planId], queryFn: () => apiGet<Letter>(`/api/v1/clinical/physio/wc/plans/${planId}/discharge-letter`) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorBlock error={q.error} />;
  const l = q.data!;
  return (
    <article className="mx-auto max-w-2xl space-y-4 bg-card p-6 print:p-0" data-testid="discharge-letter">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t("physio.letter.title")}</h1>
        <Button className="min-h-11 print:hidden" onClick={() => window.print()}>{t("physio.letter.print")}</Button>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="font-medium">{t("physio.letter.clinic")}</dt><dd>{ar ? l.clinic?.nameAr || l.clinic?.nameEn : l.clinic?.nameEn}</dd>
        <dt className="font-medium">{t("physio.letter.patient")}</dt><dd>{ar ? l.patient?.nameAr || l.patient?.nameEn : l.patient?.nameEn}</dd>
        <dt className="font-medium">{t("physio.letter.to")}</dt><dd>{l.referrer?.name ?? t("physio.letter.directAccess")}</dd>
        <dt className="font-medium">{t("physio.letter.period")}</dt><dd>{fmtDate(l.startedAt)} – {fmtDate(l.dischargedAt)}</dd>
        <dt className="font-medium">{t("physio.letter.sessions")}</dt><dd>{t("physio.sessionsOf", { done: l.sessions.completed, total: l.sessions.planned })}</dd>
        {l.pain ? (<><dt className="font-medium">{t("physio.painNrs")}</dt><dd>{l.pain.first} → {l.pain.last}</dd></>) : null}
      </dl>
      {l.outcomes.length ? (
        <table className="w-full text-sm">
          <caption className="text-start font-medium">{t("physio.outcomes.title")}</caption>
          <thead><tr><th className="text-start">{t("physio.letter.measure")}</th><th>{t("physio.letter.baseline")}</th><th>{t("physio.letter.latest")}</th><th>{t("physio.letter.change")}</th></tr></thead>
          <tbody>{l.outcomes.map((o) => <tr key={o.instrument}><td>{ar ? o.nameAr : o.nameEn}</td><td className="text-center">{o.baseline}</td><td className="text-center">{o.latest}</td><td className="text-center">{o.improvement > 0 ? "+" : ""}{o.improvement}</td></tr>)}</tbody>
        </table>
      ) : null}
      <section><h2 className="font-medium">{t("physio.discharge.summary")}</h2><p className="text-sm whitespace-pre-wrap">{l.summary}</p></section>
      {l.homeProgramme.length ? <section><h2 className="font-medium">{t("physio.hep.title")}</h2><ul className="list-disc ps-5 text-sm">{l.homeProgramme.map((e, i) => <li key={i}>{ar ? e.nameAr : e.nameEn}{e.sets ? ` · ${e.sets}×${e.reps ?? ""}` : ""}</li>)}</ul></section> : null}
      <footer className="text-sm">{l.clinicianName}</footer>
    </article>
  );
}
