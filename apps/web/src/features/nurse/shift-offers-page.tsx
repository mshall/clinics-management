import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/http";
import { EmptyBlock, Field, GateNotice, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "./nurse-shared";
import { fmtDateTime, isGateError, useErrorText, useIsAgency } from "./nurse-shared-utils";

type Offer = { id: string; startsAt: string; endsAt?: string; durationHours: number; zone: string | null; note: string | null; status?: string; expiresAt: string };

/** N07 — open shift offers: the agency posts, verified nurses in the zone take it from the phone (first wins). */
export function ShiftOffersPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const agency = useIsAgency();
  const mine = useQuery({ queryKey: ["nurse", "offers", "mine"], queryFn: () => apiGet<{ verified: boolean; items: Offer[] }>("/api/v1/nurse/shift-offers/mine"), retry: false });
  const all = useQuery({ queryKey: ["nurse", "offers", "all"], queryFn: () => apiGet<{ items: Offer[] }>("/api/v1/nurse/shift-offers"), retry: false, enabled: agency });
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [f, setF] = useState({ startsAt: "", durationHours: "12", zone: "", note: "" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["nurse", "offers"] });
  const create = useMutation({ mutationFn: () => apiPost("/api/v1/nurse/shift-offers", { patientId: patient!.id, startsAt: new Date(f.startsAt).toISOString(), durationHours: Number(f.durationHours), zone: f.zone || undefined, note: f.note || undefined }), onSuccess: () => { toast.success(t("nurse.wc.offers.posted")); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const accept = useMutation({ mutationFn: (id: string) => apiPost(`/api/v1/nurse/shift-offers/${id}/accept`, {}), onSuccess: () => { toast.success(t("nurse.wc.offers.accepted")); refresh(); }, onError: (e) => toast.error(errText(e)) });
  if (mine.error && isGateError(mine.error)) return <PageShell title={t("nurse.wc.offers.title")}><GateNotice feature="nurse.shift_offers" /></PageShell>;
  return (
    <PageShell title={t("nurse.wc.offers.title")} subtitle={t("nurse.wc.offers.subtitle")} testId="nurse-shift-offers">
      {all.isSuccess ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("nurse.wc.offers.post")}</CardTitle></CardHeader>
          <CardContent>
            <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <PatientPicker value={patient} onChange={setPatient} id="offer-patient" />
              <Field label={t("nurse.wc.offers.startsAt")} htmlFor="of-s"><Input id="of-s" type="datetime-local" required value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
              <Field label={t("nurse.wc.offers.hours")} htmlFor="of-h"><select id="of-h" className={selectClass} value={f.durationHours} onChange={(e) => setF({ ...f, durationHours: e.target.value })}>{["8", "12", "24"].map((h) => <option key={h} value={h}>{h}</option>)}</select></Field>
              <Field label={t("nurse.wc.offers.zone")} htmlFor="of-z"><Input id="of-z" value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value })} /></Field>
              <div className="md:col-span-2"><Field label={t("nurse.wc.offers.note")} htmlFor="of-n"><Input id="of-n" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field></div>
              <Button type="submit" className="min-h-11" disabled={!patient || !f.startsAt || create.isPending}>{t("nurse.wc.offers.postButton")}</Button>
            </form>
            <ul className="mt-4 space-y-1 text-sm">{(all.data?.items ?? []).map((o) => <li key={o.id}><StatusPill tone={o.status === "OPEN" ? "warn" : o.status === "ACCEPTED" ? "ok" : "muted"}>{t(`nurse.wc.offers.status.${o.status}`)}</StatusPill> {fmtDateTime(o.startsAt)} · {o.durationHours}h{o.zone ? ` · ${o.zone}` : ""}</li>)}</ul>
          </CardContent>
        </Card>
      ) : null}
      <h2 className="text-lg font-semibold">{t("nurse.wc.offers.forYou")}</h2>
      {mine.isLoading ? <LoadingBlock /> : mine.data && !mine.data.verified ? <p role="status" className="text-sm">{t("nurse.wc.offers.notVerified")}</p> : !mine.data?.items.length ? <EmptyBlock message={t("nurse.wc.offers.none")} /> : (
        <ul className="space-y-2">
          {mine.data.items.map((o) => (
            <li key={o.id}>
              <Card><CardContent className="flex flex-wrap items-center gap-3 pt-4 text-sm">
                <span className="font-medium">{fmtDateTime(o.startsAt)} · {o.durationHours}h</span>
                {o.zone ? <StatusPill tone="muted">{o.zone}</StatusPill> : null}
                {o.note ? <span>{o.note}</span> : null}
                <Button className="ms-auto min-h-11" disabled={accept.isPending} onClick={() => accept.mutate(o.id)}>{t("nurse.wc.offers.take")}</Button>
              </CardContent></Card>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

type Draft = { procedure: string; title: { en: string; ar: string }; items: { en: string; ar: string }[]; fields: { key: string; en: string; ar: string; kind: string }[]; nextDueDays: number | null };
type Tpl = { id: string; procedure: string; titleEn: string; titleAr: string; status: string; version: number };

/** N08 — the agency's procedure checklists: copy a built-in draft (structure only, awaiting CMO review), review it, publish. */
export function ChecklistTemplatesPage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const errText = useErrorText();
  const drafts = useQuery({ queryKey: ["nurse", "checklist-drafts"], queryFn: () => apiGet<{ items: Draft[] }>("/api/v1/nurse/checklists/drafts") });
  const tpls = useQuery({ queryKey: ["nurse", "checklists", "all"], queryFn: () => apiGet<{ items: Tpl[] }>("/api/v1/nurse/checklists/templates"), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["nurse", "checklists"] });
  const copy = useMutation({ mutationFn: (d: Draft) => apiPost("/api/v1/nurse/checklists/templates", { procedure: d.procedure, titleEn: d.title.en, titleAr: d.title.ar, items: d.items, fields: d.fields, nextDueDays: d.nextDueDays, copiedFrom: `builtin:${d.procedure}` }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  const publish = useMutation({ mutationFn: (id: string) => apiPost(`/api/v1/nurse/checklists/templates/${id}/publish`, {}), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  if (tpls.error && isGateError(tpls.error)) return <PageShell title={t("nurse.wc.checklist.templates")}><GateNotice feature="nurse.procedure_checklists" /></PageShell>;
  return (
    <PageShell title={t("nurse.wc.checklist.templates")} subtitle={t("nurse.wc.checklist.templatesHelp")} testId="nurse-checklist-templates">
      <ul className="space-y-2">{(tpls.data?.items ?? []).map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm"><StatusPill tone={x.status === "PUBLISHED" ? "ok" : "warn"}>{t(`nurse.wc.checklist.status.${x.status}`)}</StatusPill>{ar ? x.titleAr : x.titleEn} (v{x.version}){x.status === "DRAFT" ? <Button size="sm" className="min-h-10" onClick={() => publish.mutate(x.id)}>{t("nurse.wc.checklist.publish")}</Button> : null}</li>)}</ul>
      <h2 className="text-lg font-semibold">{t("nurse.wc.checklist.drafts")}</h2>
      <p className="text-sm text-muted-foreground">{t("nurse.wc.checklist.draftsNote")}</p>
      <ul className="grid gap-2 md:grid-cols-2">{(drafts.data?.items ?? []).map((d) => <li key={d.procedure}><Card><CardContent className="space-y-1 pt-4 text-sm"><p className="font-medium">{ar ? d.title.ar : d.title.en}</p><ol className="list-decimal ps-5">{d.items.map((i, k) => <li key={k}>{ar ? i.ar : i.en}</li>)}</ol><Button size="sm" variant="outline" className="min-h-10" onClick={() => copy.mutate(d)}>{t("nurse.wc.checklist.copy")}</Button></CardContent></Card></li>)}</ul>
    </PageShell>
  );
}
