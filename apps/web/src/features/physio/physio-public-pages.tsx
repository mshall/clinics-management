import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { apiGet, apiPost } from "@/lib/http";
import { InstrumentForm, pick, type InstrumentView } from "../wc-shared/instrument-form";

/** Shared frame for the patient pages: bilingual switch, large type, RTL-aware, no sign-in, no patient data shown. */
function PublicFrame({ clinic, children }: { clinic?: string | null; children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  return (
    <main className="mx-auto min-h-dvh max-w-xl space-y-4 bg-background p-4 text-base" dir={ar ? "rtl" : "ltr"}>
      <header className="flex items-center justify-between gap-2">
        <p className="font-semibold">{clinic ?? "Kiorly"}</p>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => void i18n.changeLanguage(ar ? "en" : "ar")}>{t("physio.public.switchLang")}</Button>
      </header>
      {children}
    </main>
  );
}

/** T02 — the patient completes an outcome questionnaire on the phone (one-use link). */
export function PublicOutcomePage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const q = useQuery({ queryKey: ["public-outcome", token], queryFn: () => apiGet<{ clinicNameEn: string | null; clinicNameAr: string | null; completed: boolean; instrument: InstrumentView }>(`/api/v1/public/physio/outcome/${encodeURIComponent(token)}`), retry: false });
  const [done, setDone] = useState(false);
  const submit = useMutation({ mutationFn: (answers: unknown) => apiPost(`/api/v1/public/physio/outcome/${encodeURIComponent(token)}`, { answers }), onSuccess: () => setDone(true) });
  const clinic = ar ? q.data?.clinicNameAr || q.data?.clinicNameEn : q.data?.clinicNameEn;
  if (q.isLoading) return <PublicFrame><p aria-busy>{t("physio.public.loading")}</p></PublicFrame>;
  if (q.error || !q.data) return <PublicFrame><p role="alert">{t("physio.public.invalid")}</p></PublicFrame>;
  if (done || q.data.completed) return <PublicFrame clinic={clinic}><p className="flex items-center gap-2 text-lg" role="status"><CheckCircle2 className="size-6 text-primary" aria-hidden />{t("physio.public.thanks")}</p></PublicFrame>;
  return (
    <PublicFrame clinic={clinic}>
      <h1 className="text-xl font-semibold">{pick(q.data.instrument.name, i18n.language)}</h1>
      <InstrumentForm inst={q.data.instrument} onSubmit={(a) => submit.mutate(a)} submitting={submit.isPending} submitLabel={t("physio.public.send")} idPrefix="pub" />
      {submit.isError ? <p role="alert" className="text-destructive">{t("physio.public.failed")}</p> : null}
    </PublicFrame>
  );
}

type Today = { date: string; adherenceEnabled: boolean; exercises: { ref: string; nameEn: string; nameAr: string; instructionsEn: string | null; instructionsAr: string | null; sets: number | null; reps: number | null; holdSeconds: number | null; timesPerDay: number; media: { key: string; contentType: string }[]; doneToday: boolean }[]; last14: { overallPct: number } };

/** T03 — the patient's programme for today: exercises with images or videos, a tick per exercise, the last two weeks. */
export function PublicHepPage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const key = ["public-hep", token];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<Today>(`/api/v1/public/physio/hep/${encodeURIComponent(token)}/today`), retry: false });
  const tick = useMutation({ mutationFn: (ref: string) => apiPost(`/api/v1/public/physio/hep/${encodeURIComponent(token)}/done`, { ref }), onSuccess: () => void qc.invalidateQueries({ queryKey: key }) });
  if (q.isLoading) return <PublicFrame><p aria-busy>{t("physio.public.loading")}</p></PublicFrame>;
  if (q.error || !q.data) return <PublicFrame><p role="alert">{t("physio.public.invalid")}</p></PublicFrame>;
  const media = (k: string) => `/api/v1/public/physio/hep/${encodeURIComponent(token)}/media?key=${encodeURIComponent(k)}`;
  return (
    <PublicFrame>
      <h1 className="text-xl font-semibold">{t("physio.public.todayTitle")}</h1>
      {q.data.adherenceEnabled ? <p className="text-sm text-muted-foreground">{t("physio.public.last14", { pct: q.data.last14.overallPct })}</p> : null}
      <ul className="space-y-4">
        {q.data.exercises.map((e) => (
          <li key={e.ref} className="space-y-2 rounded-lg border p-3">
            <h2 className="text-lg font-medium">{ar ? e.nameAr : e.nameEn}</h2>
            <p>{ar ? e.instructionsAr : e.instructionsEn}</p>
            <p className="text-sm">{[e.sets ? t("physio.public.sets", { n: e.sets }) : null, e.reps ? t("physio.public.reps", { n: e.reps }) : null, e.holdSeconds ? t("physio.public.hold", { n: e.holdSeconds }) : null, e.timesPerDay > 1 ? t("physio.public.timesPerDay", { n: e.timesPerDay }) : null].filter(Boolean).join(" · ")}</p>
            {e.media.map((m) => m.contentType.startsWith("video/") ? <video key={m.key} src={media(m.key)} controls playsInline className="w-full rounded-md" /> : <img key={m.key} src={media(m.key)} alt={ar ? e.nameAr : e.nameEn} className="w-full rounded-md" loading="lazy" />)}
            {q.data!.adherenceEnabled ? (
              <Button className="min-h-12 w-full text-base" variant={e.doneToday ? "outline" : "default"} disabled={e.doneToday || tick.isPending} onClick={() => tick.mutate(e.ref)} aria-pressed={e.doneToday}>
                {e.doneToday ? t("physio.public.doneToday") : t("physio.public.markDone")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </PublicFrame>
  );
}
