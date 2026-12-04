import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost } from "@/lib/http";
import { EmptyBlock, ErrorBlock, Field, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "../nurse/nurse-shared";
import { useErrorText } from "../nurse/nurse-shared-utils";

/**
 * FC-WC S03 digital forms (contracts 1.62.0 clinic.digital_forms). Managers write forms and approve them (consent wording needs the legal review reference);
 * the patient fills an approved form on a clinic tablet or at home through a one-use link. New pages only.
 */
const BASE = "/api/v1/clinic/wc/forms";
type FormField = { id: string; kind: "TEXT" | "YES_NO" | "CHOICE" | "DATE"; labelEn: string; labelAr: string; required?: boolean; options?: { value: string; labelEn: string; labelAr: string }[] };
type FormView = { id: string; familyRef: string; version: number; kind: string; titleEn: string; titleAr: string; bodyEn: string; bodyAr: string; fields: FormField[]; status: string; digest: string; legalReviewRef: string | null };
type Answers = Record<string, string | boolean>;
const KINDS = ["INTAKE", "MEDICAL_HISTORY", "QUESTIONNAIRE", "CONSENT"] as const;
const FIELD_KINDS = ["TEXT", "YES_NO", "CHOICE", "DATE"] as const;

/** Renders the questions and a typed signature; the same block on the tablet and on the patient's phone. */
function FormFill({ form, onSubmit, submitting, idPrefix }: { form: FormView; onSubmit: (a: { answers: Answers; signature: { signedBy: "PATIENT" | "GUARDIAN"; signerName: string; method: "TYPED"; signature: string; locale: "en" | "ar" } }) => void; submitting: boolean; idPrefix: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const [answers, setAnswers] = useState<Answers>({});
  const [signer, setSigner] = useState("");
  const [by, setBy] = useState<"PATIENT" | "GUARDIAN">("PATIENT");
  const [agree, setAgree] = useState(false);
  const body = ar ? form.bodyAr : form.bodyEn;
  const missing = form.fields.filter((f) => f.required && (answers[f.id] === undefined || answers[f.id] === ""));
  const ready = missing.length === 0 && signer.trim().length >= 2 && agree;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) onSubmit({ answers, signature: { signedBy: by, signerName: signer.trim(), method: "TYPED", signature: signer.trim(), locale: ar ? "ar" : "en" } }); }}>
      {body ? <div className="whitespace-pre-wrap rounded-xl border bg-muted/30 p-3 text-sm" dir="auto">{body}</div> : null}
      {form.fields.map((f) => {
        const id = `${idPrefix}-${f.id}`;
        const label = `${ar ? f.labelAr : f.labelEn}${f.required ? " *" : ""}`;
        if (f.kind === "YES_NO") return (
          <fieldset key={f.id} className="space-y-2">
            <legend className="text-sm font-medium">{label}</legend>
            <div className="flex gap-2">
              {[true, false].map((v) => (
                <Button key={String(v)} type="button" variant={answers[f.id] === v ? "default" : "outline"} className="min-h-11 flex-1" aria-pressed={answers[f.id] === v} onClick={() => setAnswers({ ...answers, [f.id]: v })}>{v ? t("forms.yes") : t("forms.no")}</Button>
              ))}
            </div>
          </fieldset>
        );
        if (f.kind === "CHOICE") return (
          <Field key={f.id} label={label} htmlFor={id}>
            <select id={id} className={selectClass} value={(answers[f.id] as string) ?? ""} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })}>
              <option value="">{t("forms.choose")}</option>
              {f.options!.map((o) => <option key={o.value} value={o.value}>{ar ? o.labelAr : o.labelEn}</option>)}
            </select>
          </Field>
        );
        return (
          <Field key={f.id} label={label} htmlFor={id}>
            {f.kind === "DATE"
              ? <Input id={id} type="date" className="min-h-12" value={(answers[f.id] as string) ?? ""} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })} />
              : <Textarea id={id} rows={2} dir="auto" value={(answers[f.id] as string) ?? ""} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })} />}
          </Field>
        );
      })}
      <fieldset className="space-y-3 rounded-xl border p-3">
        <legend className="px-1 text-sm font-medium">{t("forms.signature")}</legend>
        <div className="flex gap-2">
          {(["PATIENT", "GUARDIAN"] as const).map((v) => <Button key={v} type="button" variant={by === v ? "default" : "outline"} className="min-h-11 flex-1" aria-pressed={by === v} onClick={() => setBy(v)}>{t(`forms.by.${v}`)}</Button>)}
        </div>
        <Field label={t("forms.signerName")} htmlFor={`${idPrefix}-signer`} hint={t("forms.typedHint")}>
          <Input id={`${idPrefix}-signer`} className="min-h-12" autoComplete="name" value={signer} onChange={(e) => setSigner(e.target.value)} />
        </Field>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 size-5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>{t("forms.confirm")}</span>
        </label>
      </fieldset>
      {missing.length ? <p className="text-sm text-muted-foreground">{t("forms.missing", { count: missing.length })}</p> : null}
      <Button type="submit" className="min-h-12 w-full text-base" disabled={!ready || submitting}>{t("forms.sign")}</Button>
    </form>
  );
}

type Draft = { familyRef?: string; kind: string; titleEn: string; titleAr: string; bodyEn: string; bodyAr: string; fields: FormField[] };
const emptyDraft = (): Draft => ({ kind: "INTAKE", titleEn: "", titleAr: "", bodyEn: "", bodyAr: "", fields: [{ id: "q1", kind: "TEXT", labelEn: "", labelAr: "", required: false }] });

/** Managers: the clinic's forms, a simple editor (questions in both languages), approval, and links to fill or send. */
export function FormsPage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const errText = useErrorText();
  const list = useQuery({ queryKey: ["clinic-wc", "forms"], queryFn: () => apiGet<{ items: FormView[] }>(`${BASE}/templates`) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [legal, setLegal] = useState<Record<string, string>>({});
  const [sendFor, setSendFor] = useState<string | null>(null);
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["clinic-wc", "forms"] });
  const save = useMutation({ mutationFn: (d: Draft) => apiPost<FormView>(`${BASE}/templates`, d), onSuccess: () => { toast.success(t("forms.saved")); setDraft(null); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const approve = useMutation({ mutationFn: (f: FormView) => apiPost(`${BASE}/templates/${f.id}/approve`, { legalReviewRef: legal[f.id] || undefined }), onSuccess: () => { toast.success(t("forms.approved")); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const send = useMutation({ mutationFn: (f: { templateId: string; patientId: string }) => apiPost<{ path: string }>(`${BASE}/links`, f), onSuccess: (r) => setLink(`${window.location.origin}${r.path}`), onError: (e) => toast.error(errText(e)) });
  const setField = (i: number, patch: Partial<FormField>) => setDraft((d) => d && { ...d, fields: d.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  return (
    <PageShell title={t("forms.title")} subtitle={t("forms.subtitle")} testId="forms-page" actions={draft ? null : <Button type="button" className="min-h-11" onClick={() => setDraft(emptyDraft())}><Plus className="size-4" aria-hidden />{t("forms.new")}</Button>}>
      {draft ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{draft.familyRef ? t("forms.newVersion") : t("forms.new")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label={t("forms.kind")} htmlFor="frm-kind">
              <select id="frm-kind" className={selectClass} value={draft.kind} disabled={Boolean(draft.familyRef)} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
                {KINDS.map((k) => <option key={k} value={k}>{t(`forms.kinds.${k}`)}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("forms.titleEn")} htmlFor="frm-te"><Input id="frm-te" dir="ltr" className="min-h-12" value={draft.titleEn} onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })} /></Field>
              <Field label={t("forms.titleAr")} htmlFor="frm-ta"><Input id="frm-ta" dir="rtl" className="min-h-12" value={draft.titleAr} onChange={(e) => setDraft({ ...draft, titleAr: e.target.value })} /></Field>
              <Field label={t("forms.bodyEn")} htmlFor="frm-be"><Textarea id="frm-be" dir="ltr" rows={4} value={draft.bodyEn} onChange={(e) => setDraft({ ...draft, bodyEn: e.target.value })} /></Field>
              <Field label={t("forms.bodyAr")} htmlFor="frm-ba"><Textarea id="frm-ba" dir="rtl" rows={4} value={draft.bodyAr} onChange={(e) => setDraft({ ...draft, bodyAr: e.target.value })} /></Field>
            </div>
            {draft.kind === "CONSENT" ? <p className="text-sm text-muted-foreground">{t("forms.consentNote")}</p> : null}
            <h3 className="text-sm font-semibold">{t("forms.questions")}</h3>
            {draft.fields.map((f, i) => (
              <div key={i} className="space-y-2 rounded-xl border p-3" data-testid="frm-question">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label={t("forms.labelEn")} htmlFor={`frm-le-${i}`}><Input id={`frm-le-${i}`} dir="ltr" className="min-h-11" value={f.labelEn} onChange={(e) => setField(i, { labelEn: e.target.value })} /></Field>
                  <Field label={t("forms.labelAr")} htmlFor={`frm-la-${i}`}><Input id={`frm-la-${i}`} dir="rtl" className="min-h-11" value={f.labelAr} onChange={(e) => setField(i, { labelAr: e.target.value })} /></Field>
                  <Field label={t("forms.answerKind")} htmlFor={`frm-k-${i}`}>
                    <select id={`frm-k-${i}`} className={selectClass} value={f.kind} onChange={(e) => setField(i, { kind: e.target.value as FormField["kind"], options: e.target.value === "CHOICE" ? [{ value: "a", labelEn: "", labelAr: "" }, { value: "b", labelEn: "", labelAr: "" }] : undefined })}>
                      {FIELD_KINDS.map((k) => <option key={k} value={k}>{t(`forms.fieldKinds.${k}`)}</option>)}
                    </select>
                  </Field>
                  <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={Boolean(f.required)} onChange={(e) => setField(i, { required: e.target.checked })} />{t("forms.required")}</label>
                </div>
                {f.kind === "CHOICE" ? f.options!.map((o, k) => (
                  <div key={k} className="grid grid-cols-2 gap-2">
                    <Input aria-label={`${t("forms.optionEn")} ${k + 1}`} dir="ltr" className="min-h-11" value={o.labelEn} onChange={(e) => setField(i, { options: f.options!.map((x, m) => (m === k ? { ...x, labelEn: e.target.value } : x)) })} />
                    <Input aria-label={`${t("forms.optionAr")} ${k + 1}`} dir="rtl" className="min-h-11" value={o.labelAr} onChange={(e) => setField(i, { options: f.options!.map((x, m) => (m === k ? { ...x, labelAr: e.target.value } : x)) })} />
                  </div>
                )) : null}
                <div className="flex flex-wrap gap-2">
                  {f.kind === "CHOICE" ? <Button type="button" variant="outline" className="min-h-11" onClick={() => setField(i, { options: [...f.options!, { value: String.fromCharCode(97 + f.options!.length), labelEn: "", labelAr: "" }] })}>{t("forms.addOption")}</Button> : null}
                  {draft.fields.length > 1 ? <Button type="button" variant="outline" className="min-h-11" aria-label={t("forms.removeQuestion")} onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button> : null}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setDraft({ ...draft, fields: [...draft.fields, { id: `q${draft.fields.length + 1}_${Date.now().toString(36).slice(-3)}`, kind: "TEXT", labelEn: "", labelAr: "", required: false }] })}>{t("forms.addQuestion")}</Button>
              <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate(draft)}>{t("forms.saveDraft")}</Button>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDraft(null)}>{t("forms.cancel")}</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
      {list.isLoading ? <LoadingBlock /> : list.isError ? <ErrorBlock error={list.error} onRetry={() => void list.refetch()} /> : (list.data?.items.length ?? 0) === 0 ? <EmptyBlock message={t("forms.none")} /> : (
        <ul className="space-y-2">
          {list.data!.items.map((f) => (
            <li key={f.id} className="space-y-2 rounded-xl border p-3" data-testid="form-template">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{ar ? f.titleAr : f.titleEn}</span>
                <span className="text-sm text-muted-foreground">{t(`forms.kinds.${f.kind}`)} · {t("forms.version", { v: f.version })}</span>
                <StatusPill tone={f.status === "APPROVED" ? "ok" : "warn"}>{t(`forms.status.${f.status}`)}</StatusPill>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {f.status === "DRAFT" ? (
                  <>
                    {f.kind === "CONSENT" ? <Field label={t("forms.legalReviewRef")} htmlFor={`lr-${f.id}`}><Input id={`lr-${f.id}`} className="min-h-11" value={legal[f.id] ?? ""} onChange={(e) => setLegal({ ...legal, [f.id]: e.target.value })} /></Field> : null}
                    <Button type="button" className="min-h-11" disabled={approve.isPending || (f.kind === "CONSENT" && !(legal[f.id] ?? "").trim())} onClick={() => approve.mutate(f)}>{t("forms.approve")}</Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => setDraft({ familyRef: f.familyRef, kind: f.kind, titleEn: f.titleEn, titleAr: f.titleAr, bodyEn: f.bodyEn, bodyAr: f.bodyAr, fields: f.fields })}>{t("forms.edit")}</Button>
                  </>
                ) : (
                  <>
                    <Button asChild className="min-h-11"><Link to={`/quality/forms/${f.id}/fill`}>{t("forms.fillAtClinic")}</Link></Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => { setSendFor(f.id); setLink(null); setPatient(null); }}>{t("forms.sendLink")}</Button>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => setDraft({ familyRef: f.familyRef, kind: f.kind, titleEn: f.titleEn, titleAr: f.titleAr, bodyEn: f.bodyEn, bodyAr: f.bodyAr, fields: f.fields })}>{t("forms.newVersion")}</Button>
                  </>
                )}
              </div>
              {sendFor === f.id ? (
                <div className="space-y-2 rounded-lg bg-muted/30 p-3">
                  <PatientPicker value={patient} onChange={setPatient} label={t("dataRequests.patient")} id={`send-${f.id}`} />
                  <Button type="button" className="min-h-11" disabled={!patient || send.isPending} onClick={() => send.mutate({ templateId: f.id, patientId: patient!.id })}>{t("forms.createLink")}</Button>
                  {link ? <p className="break-all text-sm" dir="ltr" data-testid="form-link">{link}</p> : null}
                  {link ? <p className="text-xs text-muted-foreground">{t("forms.linkNote")}</p> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

/** Clinic tablet: staff choose the patient, then hand the tablet over; the patient reads, answers and signs. */
export function FormFillPage() {
  const { templateId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const errText = useErrorText();
  const list = useQuery({ queryKey: ["clinic-wc", "forms"], queryFn: () => apiGet<{ items: FormView[] }>(`${BASE}/templates`) });
  const form = useMemo(() => list.data?.items.find((f) => f.id === templateId), [list.data, templateId]);
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const [key] = useState(() => `tab-${templateId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  const submit = useMutation({
    mutationFn: (x: { answers: Answers; signature: unknown }) => apiPost<{ changedFieldIds: string[] }>(`${BASE}/submissions`, { patientId: patient!.id, templateId, digest: form!.digest, answers: x.answers, signature: x.signature, idempotencyKey: key }),
    onSuccess: (r) => setDone(r.changedFieldIds),
    onError: (e) => toast.error(errText(e)),
  });
  if (list.isLoading) return <PageShell title={t("forms.title")}><LoadingBlock /></PageShell>;
  if (!form || form.status !== "APPROVED") return <PageShell title={t("forms.title")}><EmptyBlock message={t("forms.notAvailable")} /></PageShell>;
  return (
    <PageShell title={ar ? form.titleAr : form.titleEn} subtitle={t("forms.tabletSubtitle")} testId="form-fill-page">
      {done ? (
        <Card><CardContent className="space-y-2 pt-6" role="status">
          <p className="flex items-center gap-2 text-lg"><CheckCircle2 className="size-6 text-primary" aria-hidden />{t("forms.thanks")}</p>
          {done.length ? <p className="text-sm">{t("forms.changedSinceLast", { count: done.length })}</p> : null}
          <Button asChild variant="outline" className="min-h-11"><Link to="/quality/forms">{t("forms.back")}</Link></Button>
        </CardContent></Card>
      ) : !patient ? (
        <Card><CardContent className="space-y-3 pt-6"><PatientPicker value={patient} onChange={setPatient} label={t("dataRequests.patient")} id="fill-patient" /></CardContent></Card>
      ) : (
        <Card><CardContent className="pt-6"><FormFill form={form} submitting={submit.isPending} idPrefix="tab" onSubmit={(x) => submit.mutate(x)} /></CardContent></Card>
      )}
    </PageShell>
  );
}

/** The patient's phone: one-use link, no sign-in, no patient data shown. */
export function PublicFormPage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const q = useQuery({ queryKey: ["public-form", token], queryFn: () => apiGet<{ clinicName: string; clinicNameAr: string; form: FormView }>(`/api/v1/public/forms/${encodeURIComponent(token)}`), retry: false });
  const [done, setDone] = useState(false);
  const submit = useMutation({ mutationFn: (x: { answers: Answers; signature: unknown }) => apiPost(`/api/v1/public/forms/${encodeURIComponent(token)}`, { digest: q.data!.form.digest, ...x }), onSuccess: () => setDone(true) });
  const clinic = q.data ? (ar && q.data.clinicNameAr ? q.data.clinicNameAr : q.data.clinicName) : "Kiorly";
  return (
    <main className="mx-auto min-h-dvh max-w-xl space-y-4 bg-background p-4 text-base" dir={ar ? "rtl" : "ltr"} data-testid="public-form-page">
      <header className="flex items-center justify-between gap-2">
        <p className="font-semibold">{clinic}</p>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => void i18n.changeLanguage(ar ? "en" : "ar")}>{t("physio.public.switchLang")}</Button>
      </header>
      {q.isLoading ? <p aria-busy>{t("physio.public.loading")}</p> : q.isError || !q.data ? <p role="alert">{t("forms.linkInvalid")}</p> : done ? (
        <p className="flex items-center gap-2 text-lg" role="status"><CheckCircle2 className="size-6 text-primary" aria-hidden />{t("forms.thanks")}</p>
      ) : (
        <>
          <h1 className="text-xl font-semibold">{ar ? q.data.form.titleAr : q.data.form.titleEn}</h1>
          <FormFill form={q.data.form} submitting={submit.isPending} idPrefix="pub" onSubmit={(x) => submit.mutate(x)} />
          {submit.isError ? <p role="alert" className="text-destructive">{t("forms.sendFailed")}</p> : null}
        </>
      )}
    </main>
  );
}
