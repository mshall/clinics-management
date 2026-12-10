import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPatch, apiPost } from "@/lib/http";
import { EmptyBlock, Field, LoadingBlock, PageShell, selectClass, StatusPill } from "../nurse/nurse-shared";
import { fmtDateTime, useErrorText } from "../nurse/nurse-shared-utils";

/** CM06 (clinic.insurance_v2): plans under each payer and the denial work queue. Managers and finance. */
type Plan = { id: string; planRef: string; nameEn: string; nameAr: string; coverageBps: number; copayMinor: number | null; isDefault: boolean; active: boolean };
type Registry = { payers: { id: string; nameEn: string; nameAr: string; active: boolean; plans: Plan[] }[] };
type Reason = { code: string; en: string; ar: string };
type Item = { claimLineId: string; externalRef: string; payerNameEn: string; payerNameAr: string; amountMinor: number; currency: string; payerReason: string | null; deniedAt: string; ageDays: number; bucket: string; reasonCode: string | null; note: string | null; status: string };
type Queue = { reasons: Reason[]; items: Item[]; openByAge: Record<string, { count: number; amountMinor: number | null }>; uncoded: number };
const BASE = "/api/v1/clinic/insurance-v2";
const BUCKETS = ["0_30", "31_60", "61_90", "OVER_90"] as const;
const STATUSES = ["OPEN", "IN_PROGRESS", "APPEALED", "WRITTEN_OFF", "CLOSED"] as const;
const money = (m: number) => (m / 100).toFixed(2);

export function InsuranceV2Page() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"plans" | "denials">("denials");
  return (
    <PageShell title={t("insuranceV2.title")} subtitle={t("insuranceV2.subtitle")} testId="insurance-v2-page">
      <div role="tablist" className="flex gap-2">
        {(["denials", "plans"] as const).map((k) => (
          <Button key={k} role="tab" aria-selected={tab === k} type="button" variant={tab === k ? "default" : "outline"} className="min-h-11" onClick={() => setTab(k)}>{t(`insuranceV2.tabs.${k}`)}</Button>
        ))}
      </div>
      {tab === "plans" ? <Plans /> : <Denials />}
    </PageShell>
  );
}

function Plans() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const errText = useErrorText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["insurance-v2", "plans"], queryFn: () => apiGet<Registry>(`${BASE}/plans`) });
  const [form, setForm] = useState({ payerId: "", planRef: "", nameEn: "", coverage: "80", copay: "" });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["insurance-v2", "plans"] });
  const create = useMutation({
    mutationFn: () => apiPost(`${BASE}/payers/${form.payerId}/plans`, { planRef: form.planRef, nameEn: form.nameEn, coverageBps: Math.round(Number(form.coverage) * 100), copayMinor: form.copay ? Math.round(Number(form.copay) * 100) : null }),
    onSuccess: () => { toast.success(t("insuranceV2.planSaved")); setForm({ ...form, planRef: "", nameEn: "" }); refresh(); },
    onError: (e) => toast.error(errText(e)),
  });
  const toggle = useMutation({ mutationFn: (p: Plan) => apiPatch(`${BASE}/plans/${p.id}`, { active: !p.active }), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  if (q.isLoading) return <LoadingBlock />;
  if (!q.data?.payers.length) return <EmptyBlock message={t("insuranceV2.noPayers")} />;
  return (
    <div className="space-y-3">
      {q.data.payers.map((p) => (
        <Card key={p.id}>
          <CardHeader><CardTitle className="text-base">{ar ? p.nameAr || p.nameEn : p.nameEn}</CardTitle></CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {p.plans.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2" data-testid="iv2-plan">
                  <span>
                    <span className="font-medium">{x.isDefault ? t("insuranceV2.defaultPlan") : ar ? x.nameAr || x.nameEn : x.nameEn}</span>
                    {" · "}<span className="ltr-nums">{x.planRef}</span>
                    {" · "}{t("insuranceV2.coverage")} <span className="ltr-nums">{x.coverageBps / 100}%</span>
                    {x.copayMinor != null ? <> · {t("insuranceV2.copay")} <span className="ltr-nums">{money(x.copayMinor)}</span></> : null}
                    {!x.active ? <> · <StatusPill tone="muted">{t("insuranceV2.inactive")}</StatusPill></> : null}
                  </span>
                  {!x.isDefault ? <Button type="button" variant="ghost" className="min-h-11" onClick={() => toggle.mutate(x)}>{x.active ? t("insuranceV2.deactivate") : t("insuranceV2.activate")}</Button> : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader><CardTitle className="text-base">{t("insuranceV2.addPlan")}</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t("insuranceV2.payer")} htmlFor="iv2-payer">
            <select id="iv2-payer" className={selectClass} value={form.payerId} onChange={(e) => setForm({ ...form, payerId: e.target.value })}>
              <option value="">{t("insuranceV2.choose")}</option>
              {q.data.payers.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{ar ? p.nameAr || p.nameEn : p.nameEn}</option>)}
            </select>
          </Field>
          <Field label={t("insuranceV2.planCode")} htmlFor="iv2-ref"><Input id="iv2-ref" dir="ltr" className="min-h-11" value={form.planRef} onChange={(e) => setForm({ ...form, planRef: e.target.value })} /></Field>
          <Field label={t("insuranceV2.planName")} htmlFor="iv2-name"><Input id="iv2-name" className="min-h-11" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} /></Field>
          <Field label={t("insuranceV2.coveragePercent")} htmlFor="iv2-cov"><Input id="iv2-cov" type="number" inputMode="decimal" min={0} max={100} className="min-h-11 ltr-nums" value={form.coverage} onChange={(e) => setForm({ ...form, coverage: e.target.value })} /></Field>
          <Field label={t("insuranceV2.copayAmount")} htmlFor="iv2-copay"><Input id="iv2-copay" type="number" inputMode="decimal" min={0} className="min-h-11 ltr-nums" value={form.copay} onChange={(e) => setForm({ ...form, copay: e.target.value })} /></Field>
          <Button type="button" className="min-h-11 sm:col-span-2 sm:w-fit" disabled={!form.payerId || !form.planRef.trim() || !form.nameEn.trim() || create.isPending} onClick={() => create.mutate()}>{t("insuranceV2.savePlan")}</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function Denials() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const errText = useErrorText();
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const q = useQuery({ queryKey: ["insurance-v2", "denials", status], queryFn: () => apiGet<Queue>(`${BASE}/denials${status ? `?status=${status}` : ""}`) });
  const work = useMutation({
    mutationFn: (b: { id: string; patch: Record<string, unknown> }) => apiPatch(`${BASE}/denials/${b.id}`, b.patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["insurance-v2", "denials"] }),
    onError: (e) => toast.error(errText(e)),
  });
  if (q.isLoading) return <LoadingBlock />;
  const d = q.data;
  if (!d) return null;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="iv2-ageing">
        {BUCKETS.map((b) => (
          <Card key={b}><CardContent className="pt-4 text-sm"><div className="text-muted-foreground">{t(`insuranceV2.bucket.${b}`)}</div><div className="text-lg font-semibold ltr-nums">{d.openByAge[b]?.count ?? 0}</div><div className="ltr-nums text-muted-foreground">{d.openByAge[b]?.amountMinor === null ? "—" : money(d.openByAge[b]?.amountMinor ?? 0)}</div></CardContent></Card>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("insuranceV2.uncoded", { count: d.uncoded })}</p>
      <Field label={t("insuranceV2.filterStatus")} htmlFor="iv2-status">
        <select id="iv2-status" className={`${selectClass} max-w-xs`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t("insuranceV2.all")}</option>
          {[...STATUSES, "RESUBMITTED"].map((s) => <option key={s} value={s}>{t(`insuranceV2.status.${s}`)}</option>)}
        </select>
      </Field>
      {d.items.length === 0 ? <EmptyBlock message={t("insuranceV2.noDenials")} /> : (
        <ul className="space-y-2">
          {d.items.map((i) => (
            <li key={i.claimLineId} className="space-y-2 rounded-lg border p-3 text-sm" data-testid="iv2-denial">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><span className="font-medium ltr-nums">{i.externalRef}</span> · {ar ? i.payerNameAr || i.payerNameEn : i.payerNameEn} · <span className="ltr-nums">{money(i.amountMinor)} {i.currency}</span></span>
                <StatusPill tone={i.bucket === "OVER_90" || i.bucket === "61_90" ? "bad" : i.bucket === "31_60" ? "warn" : "muted"}>{t("insuranceV2.days", { count: i.ageDays })}</StatusPill>
              </div>
              <div className="text-muted-foreground">{t("insuranceV2.payerReason")}: {i.payerReason || "—"} · {fmtDateTime(i.deniedAt)}</div>
              {i.status === "RESUBMITTED" ? <StatusPill tone="ok">{t("insuranceV2.status.RESUBMITTED")}</StatusPill> : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select aria-label={t("insuranceV2.reason")} className={selectClass} value={i.reasonCode ?? ""} onChange={(e) => work.mutate({ id: i.claimLineId, patch: { reasonCode: e.target.value || null } })}>
                    <option value="">{t("insuranceV2.uncodedOption")}</option>
                    {d.reasons.map((r) => <option key={r.code} value={r.code}>{ar ? r.ar : r.en}</option>)}
                  </select>
                  <select aria-label={t("insuranceV2.statusLabel")} className={selectClass} value={i.status} onChange={(e) => work.mutate({ id: i.claimLineId, patch: { status: e.target.value } })}>
                    {STATUSES.map((s) => <option key={s} value={s}>{t(`insuranceV2.status.${s}`)}</option>)}
                  </select>
                  <Input aria-label={t("insuranceV2.note")} className="min-h-11" defaultValue={i.note ?? ""} placeholder={t("insuranceV2.note")} onBlur={(e) => { if ((e.target.value || null) !== i.note) work.mutate({ id: i.claimLineId, patch: { note: e.target.value || null } }); }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
