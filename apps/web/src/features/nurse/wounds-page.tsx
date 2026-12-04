import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiFetchBlob, apiGet, apiPost, apiPostFormData } from "@/lib/http";
import { TrendChart } from "../wc-shared/trend-chart";
import { EmptyBlock, ErrorBlock, Field, GateNotice, LoadingBlock, PageShell, PatientPicker, selectClass, StatusPill, type PatientLite } from "./nurse-shared";
import { fmtDateTime, isGateError, useErrorText } from "./nurse-shared-utils";

const KINDS = ["PRESSURE_INJURY", "DIABETIC_FOOT", "VENOUS", "ARTERIAL", "SURGICAL", "TRAUMATIC", "BURN", "OTHER"] as const;
const STAGES = ["STAGE_1", "STAGE_2", "STAGE_3", "STAGE_4", "UNSTAGEABLE", "DEEP_TISSUE"] as const;
const EXUDATE = ["NONE", "LOW", "MODERATE", "HIGH"] as const;
type Measurement = { id: string; measuredAt: string; lengthMm: number; widthMm: number; depthMm: number | null; areaMm2: number; exudate: string; infectionSigns: boolean; painScore: number | null; note: string | null; photos: { key: string; contentType: string }[] };
type Wound = { id: string; site: string; side: string | null; kind: string; stage: string | null; status: string; trend: { changePct: number | null; direction: string } | null; measurements: Measurement[] };

/** N02 — wound care: wounds per patient, dated measurements with photos, area and healing trend. Reached from the nav (patient picker) or a visit (patient in the URL). */
export function NurseWoundsPage() {
  const { t } = useTranslation();
  const { patientId: fromUrl } = useParams();
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const patientId = fromUrl ?? patient?.id ?? "";
  return (
    <PageShell title={t("nurse.wc.wounds.title")} subtitle={t("nurse.wc.wounds.subtitle")} testId="nurse-wounds">
      {!fromUrl ? <PatientPicker value={patient} onChange={setPatient} id="wound-patient" /> : null}
      {patientId ? <WoundList patientId={patientId} /> : null}
    </PageShell>
  );
}

function WoundList({ patientId }: { patientId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const key = ["nurse", "wounds", patientId];
  const list = useQuery({ queryKey: key, queryFn: () => apiGet<{ items: Wound[] }>(`/api/v1/nurse/patients/${patientId}/wounds`), retry: false });
  const [nw, setNw] = useState({ site: "", side: "", kind: "PRESSURE_INJURY", stage: "STAGE_2" });
  const create = useMutation({
    mutationFn: () => apiPost("/api/v1/nurse/wounds", { patientId, site: nw.site, side: nw.side || undefined, kind: nw.kind, stage: nw.kind === "PRESSURE_INJURY" ? nw.stage : undefined }),
    onSuccess: () => {
      setNw({ ...nw, site: "" });
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(errText(e)),
  });
  if (list.error && isGateError(list.error)) return <GateNotice feature="nurse.wound_care" />;
  if (list.isLoading) return <LoadingBlock />;
  if (list.error) return <ErrorBlock error={list.error} onRetry={() => void list.refetch()} />;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("nurse.wc.wounds.new")}</CardTitle></CardHeader>
        <CardContent>
          <form className="grid gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <Field label={t("nurse.wc.wounds.site")} htmlFor="w-site"><Input id="w-site" required maxLength={120} value={nw.site} onChange={(e) => setNw({ ...nw, site: e.target.value })} /></Field>
            <Field label={t("nurse.wc.wounds.side")} htmlFor="w-side">
              <select id="w-side" className={selectClass} value={nw.side} onChange={(e) => setNw({ ...nw, side: e.target.value })}>
                <option value="">—</option>
                <option value="LEFT">{t("nurse.wc.wounds.left")}</option>
                <option value="RIGHT">{t("nurse.wc.wounds.right")}</option>
              </select>
            </Field>
            <Field label={t("nurse.wc.wounds.kind")} htmlFor="w-kind">
              <select id="w-kind" className={selectClass} value={nw.kind} onChange={(e) => setNw({ ...nw, kind: e.target.value })}>
                {KINDS.map((k) => <option key={k} value={k}>{t(`nurse.wc.wounds.kinds.${k}`)}</option>)}
              </select>
            </Field>
            {nw.kind === "PRESSURE_INJURY" ? (
              <Field label={t("nurse.wc.wounds.stage")} htmlFor="w-stage">
                <select id="w-stage" className={selectClass} value={nw.stage} onChange={(e) => setNw({ ...nw, stage: e.target.value })}>
                  {STAGES.map((s) => <option key={s} value={s}>{t(`nurse.wc.wounds.stages.${s}`)}</option>)}
                </select>
              </Field>
            ) : null}
            <div className="md:col-span-4"><Button type="submit" className="min-h-11" disabled={!nw.site.trim() || create.isPending}>{t("nurse.wc.wounds.add")}</Button></div>
          </form>
        </CardContent>
      </Card>
      {!list.data?.items.length ? <EmptyBlock message={t("nurse.wc.wounds.empty")} /> : list.data.items.map((w) => <WoundCard key={w.id} wound={w} patientId={patientId} />)}
    </div>
  );
}

function WoundCard({ wound, patientId }: { wound: Wound; patientId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [m, setM] = useState({ lengthMm: "", widthMm: "", depthMm: "", exudate: "LOW", infectionSigns: false, note: "" });
  const [file, setFile] = useState<File | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["nurse", "wounds", patientId] });
  const measure = useMutation({
    mutationFn: async () => {
      const r = await apiPost<{ measurementId: string }>(`/api/v1/nurse/wounds/${wound.id}/measurements`, { lengthMm: Number(m.lengthMm), widthMm: Number(m.widthMm), depthMm: m.depthMm ? Number(m.depthMm) : undefined, exudate: m.exudate, infectionSigns: m.infectionSigns, note: m.note || undefined, clientRef: crypto.randomUUID() });
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        await apiPostFormData(`/api/v1/nurse/wounds/${wound.id}/measurements/${r.measurementId}/photos`, fd);
      }
    },
    onSuccess: () => {
      setM({ lengthMm: "", widthMm: "", depthMm: "", exudate: "LOW", infectionSigns: false, note: "" });
      setFile(null);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const close = useMutation({ mutationFn: () => apiPost(`/api/v1/nurse/wounds/${wound.id}/close`, { outcome: "HEALED" }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  const open = wound.status === "OPEN";
  return (
    <Card data-testid="wound-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          {wound.site}{wound.side ? ` (${t(`nurse.wc.wounds.${wound.side === "LEFT" ? "left" : "right"}`)})` : ""} · {t(`nurse.wc.wounds.kinds.${wound.kind}`)}
          {wound.stage ? <StatusPill tone="warn">{t(`nurse.wc.wounds.stages.${wound.stage}`)}</StatusPill> : null}
          <StatusPill tone={open ? "warn" : "ok"}>{t(`nurse.wc.wounds.status.${wound.status}`)}</StatusPill>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {wound.trend ? (
          <p className="text-sm" aria-live="polite">
            {t(`nurse.wc.wounds.trend.${wound.trend.direction}`, { pct: Math.abs(wound.trend.changePct ?? 0) })}
          </p>
        ) : null}
        <TrendChart label={t("nurse.wc.wounds.area")} unit="mm²" points={wound.measurements.map((x) => ({ at: x.measuredAt, value: x.areaMm2 }))} />
        <ul className="space-y-2">
          {wound.measurements.slice().reverse().map((x) => (
            <li key={x.id} className="rounded-md border p-2 text-sm">
              <p>{fmtDateTime(x.measuredAt)} · {x.lengthMm}×{x.widthMm}{x.depthMm != null ? `×${x.depthMm}` : ""} mm · {x.areaMm2} mm² · {t(`nurse.wc.wounds.exudates.${x.exudate}`)}{x.infectionSigns ? ` · ${t("nurse.wc.wounds.infection")}` : ""}</p>
              {x.note ? <p className="text-muted-foreground">{x.note}</p> : null}
              <div className="flex flex-wrap gap-2">{x.photos.map((p) => <WoundPhoto key={p.key} woundId={wound.id} photoKey={p.key} />)}</div>
            </li>
          ))}
        </ul>
        {open ? (
          <form className="grid gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); measure.mutate(); }}>
            <Field label={t("nurse.wc.wounds.length")} htmlFor={`l-${wound.id}`}><Input id={`l-${wound.id}`} type="number" inputMode="numeric" min={0} required value={m.lengthMm} onChange={(e) => setM({ ...m, lengthMm: e.target.value })} /></Field>
            <Field label={t("nurse.wc.wounds.width")} htmlFor={`w-${wound.id}`}><Input id={`w-${wound.id}`} type="number" inputMode="numeric" min={0} required value={m.widthMm} onChange={(e) => setM({ ...m, widthMm: e.target.value })} /></Field>
            <Field label={t("nurse.wc.wounds.depth")} htmlFor={`d-${wound.id}`}><Input id={`d-${wound.id}`} type="number" inputMode="numeric" min={0} value={m.depthMm} onChange={(e) => setM({ ...m, depthMm: e.target.value })} /></Field>
            <Field label={t("nurse.wc.wounds.exudate")} htmlFor={`x-${wound.id}`}>
              <select id={`x-${wound.id}`} className={selectClass} value={m.exudate} onChange={(e) => setM({ ...m, exudate: e.target.value })}>
                {EXUDATE.map((x) => <option key={x} value={x}>{t(`nurse.wc.wounds.exudates.${x}`)}</option>)}
              </select>
            </Field>
            <label className="flex min-h-11 items-center gap-2 text-sm md:col-span-2"><input type="checkbox" checked={m.infectionSigns} onChange={(e) => setM({ ...m, infectionSigns: e.target.checked })} />{t("nurse.wc.wounds.infection")}</label>
            <Field label={t("nurse.wc.wounds.photo")} htmlFor={`p-${wound.id}`}><Input id={`p-${wound.id}`} type="file" accept="image/jpeg,image/png,image/webp,image/heic" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <div className="md:col-span-4"><Field label={t("nurse.wc.wounds.note")} htmlFor={`n-${wound.id}`}><Textarea id={`n-${wound.id}`} maxLength={1000} value={m.note} onChange={(e) => setM({ ...m, note: e.target.value })} /></Field></div>
            <div className="flex flex-wrap gap-2 md:col-span-4">
              <Button type="submit" className="min-h-11" disabled={!m.lengthMm || !m.widthMm || measure.isPending}>{t("nurse.wc.wounds.measure")}</Button>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => close.mutate()}>{t("nurse.wc.wounds.markHealed")}</Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

function WoundPhoto({ woundId, photoKey }: { woundId: string; photoKey: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    void apiFetchBlob(`/api/v1/nurse/wounds/${woundId}/photo?key=${encodeURIComponent(photoKey)}`).then(({ blob }) => { u = URL.createObjectURL(blob); setUrl(u); }).catch(() => setUrl(null));
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [woundId, photoKey]);
  return url ? <img src={url} alt={t("nurse.wc.wounds.photoAlt")} className="size-24 rounded-md object-cover" /> : <div className="size-24 animate-pulse rounded-md bg-muted" aria-hidden />;
}
