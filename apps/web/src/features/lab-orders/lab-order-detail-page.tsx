import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { nativeSelectClassName, pageStackClassName } from "@/lib/form-control-styles";
import { useAuthStore } from "@/stores/auth-store";
import { LabOrderComposer } from "./lab-order-composer";
import { LabTrendPanel } from "./lab-trend-panel";
import { errorCodeOf, labOrderBadge, openLabOrderPdf, useLabMutations, useLabOrder, type LabImport } from "./lab-orders-api";

const STEPS = ["AWAITING_COLLECTION", "COLLECTED", "IN_LAB", "AWAITING_VALIDATION", "VALIDATED", "RELEASED"];

function ResultBlock({ r, onFollowUp, followUpDisabled }: { r: LabImport; onFollowUp: (r: LabImport) => void; followUpDisabled: boolean }) {
  const { t } = useTranslation();
  const withdrawn = r.status === "WITHDRAWN";
  // G-P0-01: a corrected version replaced this one; same "not for decisions" treatment as withdrawn, with its own wording
  const superseded = r.status === "SUPERSEDED";
  const inactive = withdrawn || superseded;
  return (
    <div className={`space-y-2 rounded-md border p-3 ${inactive ? "border-destructive/50 bg-muted" : "border-border bg-card"}`} data-testid={`lab-result-${r.reportId}`} data-status={r.status}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium" dir="ltr">{r.reportId} · v{r.reportVersion}</span>
        {r.labName ? <span className="text-muted-foreground">{r.labName}</span> : null}
        {withdrawn ? <Badge variant="muted" className="text-destructive">{t("labOrders.detail.withdrawn")}</Badge> : null}
        {superseded ? <Badge variant="muted" className="text-destructive" data-testid="lab-superseded-badge">{t("labOrders.detail.superseded", { version: r.supersededByVersion ?? "" })}</Badge> : null}
        {r.secureLink && !inactive ? <a className="underline" href={r.secureLink} target="_blank" rel="noopener noreferrer">{t("labOrders.detail.openReport")}</a> : null}
        {!inactive ? <Button size="sm" variant="outline" disabled={followUpDisabled} onClick={() => onFollowUp(r)} data-testid="lab-followup-open">{r.followUpAppointmentId ? t("labOrders.detail.followUpLinked") : t("labOrders.detail.followUp")}</Button> : null}
      </div>
      {withdrawn ? <p role="alert" className="text-sm" data-testid="lab-withdrawn-note">{t("labOrders.detail.withdrawnNote", { reason: t(`labOrders.reason.${r.withdrawReasonCode ?? "OTHER"}`, { defaultValue: r.withdrawReasonCode ?? "" }) })}</p> : null}
      {superseded ? <p role="alert" className="text-sm" data-testid="lab-superseded-note">{t("labOrders.detail.supersededNote", { version: r.supersededByVersion ?? "" })}</p> : null}
      {r.values.length ? (
        <table className="w-full text-sm" dir="ltr">
          <tbody>
            {r.values.map((v) => (
              <tr key={v.id} className={inactive ? "text-muted-foreground line-through" : ""}>
                <td className="py-1 pe-3">{v.analyteName}</td>
                <td className="py-1 pe-3 font-medium">{v.valueNum ?? v.valueText} {v.unit ?? ""}</td>
                <td className="py-1 pe-3 text-muted-foreground">{v.refLow !== null || v.refHigh !== null ? `${v.refLow ?? ""} - ${v.refHigh ?? ""}` : v.refText ?? ""}</td>
                <td className="py-1 pe-3">{v.flag && v.flag !== "NORMAL" ? <Badge variant="default">{v.flag}</Badge> : null}</td>
                <td className="py-1 text-muted-foreground">{v.method ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !inactive ? <p className="text-sm text-muted-foreground">{t("labOrders.detail.noValues")}</p> : null}
    </div>
  );
}

export function LabOrderDetailPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const { data: o, isPending } = useLabOrder(id);
  const m = useLabMutations();
  const me = useAuthStore((s) => s.user);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [amendOpen, setAmendOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState("CLINICAL_CHANGE");
  const [reason, setReason] = useState("");
  const [follow, setFollow] = useState<LabImport | null>(null);
  const [when, setWhen] = useState("");
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null);

  if (isPending) return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  if (!o) return <p className="text-sm text-muted-foreground">{t("labOrders.empty")}</p>;
  const cur = o.labSnapshots.find((s) => s.status === "ISSUED") ?? o.labSnapshots[0];
  const b = labOrderBadge(o);
  const issued = o.labDocStatus === "ISSUED";
  const draft = o.status === "DRAFT" && !o.labDocStatus;
  const canChange = issued && o.status !== "RESULTS_READY";
  const fail = (e: unknown) => toast.error(t(`labOrders.errors.${errorCodeOf(e) ?? "generic"}`, { defaultValue: t("labOrders.errors.generic") }));
  const stepIdx = o.labStatus ? STEPS.indexOf(o.labStatus) : -1;

  return (
    <div className={pageStackClassName} data-testid="lab-order-detail">
      <Link to="/lab-orders" className="text-sm underline-offset-2 hover:underline">{t("labOrders.detail.back")}</Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">{o.patient ? `${o.patient.firstNameEn} ${o.patient.lastNameEn}` : o.patientId}</h1>
        <Badge variant={b.variant} data-testid="lab-order-status">{t(`labOrders.${b.key}`)}</Badge>
        {o.labPriority ? <Badge variant="outline">{t(`labOrders.priority.${o.labPriority}`)}</Badge> : null}
        {o.collectionType ? <Badge variant="outline">{t(`labOrders.collection.${o.collectionType}`)}</Badge> : null}
        {o.labOrigin === "TELEMEDICINE" ? <Badge variant="secondary" data-testid="lab-order-tele">{t("labOrders.detail.tele")}</Badge> : null}
      </div>
      <p className="text-sm text-muted-foreground">{o.items.map((i) => (i18n.language === "ar" && i.nameAr ? i.nameAr : i.nameEn)).join(" · ")}</p>

      <div className="flex flex-wrap gap-2">
        {draft ? <Button data-testid="lab-detail-issue" disabled={m.issue.isPending} onClick={() => m.issue.mutate({ id: o.id }, { onSuccess: (r) => { toast.success(t("labOrders.composer.issued", { v: r.version })); setVerifyUrl(r.verifyUrl); }, onError: fail })}>{t("labOrders.detail.issue")}</Button> : null}
        {canChange ? <Button variant="outline" data-testid="lab-detail-amend" onClick={() => setAmendOpen(true)}>{t("labOrders.detail.amend")}</Button> : null}
        {canChange ? <Button variant="outline" data-testid="lab-detail-cancel" onClick={() => setCancelOpen(true)}>{t("labOrders.detail.cancel")}</Button> : null}
        {issued ? <Button variant="outline" data-testid="lab-detail-pdf" onClick={() => void openLabOrderPdf(o.id).catch(fail)}>{t("labOrders.detail.pdf")}</Button> : null}
        {!draft ? <Button variant="outline" data-testid="lab-detail-repeat" disabled={m.repeat.isPending} onClick={() => m.repeat.mutate(o.id, { onSuccess: (r) => toast.success(t("labOrders.detail.repeated"), { description: r.id }), onError: fail })}>{t("labOrders.detail.repeat")}</Button> : null}
      </div>
      {verifyUrl ? <p className="break-all text-xs text-muted-foreground" dir="ltr" data-testid="lab-verify-url">{t("labOrders.detail.verifyLink")}: {verifyUrl}</p> : null}

      {o.criticalAlerts.some((a) => a.status === "OPEN") ? (
        <div role="alert" className="rounded-md border border-destructive/50 bg-muted p-3 text-sm">
          <Link to="/lab-orders?tab=critical" className="font-medium underline">{t("labOrders.detail.critical")}</Link>
        </div>
      ) : null}

      <Card>
        <CardHeader><CardTitle className="text-base">{t("labOrders.detail.labProgress")}</CardTitle></CardHeader>
        <CardContent>
          {o.labStatus ? (
            <ol className="flex flex-wrap gap-2 text-xs" data-testid="lab-progress">
              {STEPS.map((s, i) => <li key={s} className={`rounded-full border px-2 py-1 ${i <= stepIdx ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"}`}>{t(`labOrders.labStatus.${s}`)}</li>)}
              {o.labStatus === "CANCELLED" ? <li className="rounded-full border border-border px-2 py-1">{t("labOrders.labStatus.CANCELLED")}</li> : null}
            </ol>
          ) : <p className="text-sm text-muted-foreground">{t("labOrders.detail.noProgress")}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t("labOrders.detail.results")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {o.labResults.length === 0 ? <p className="text-sm text-muted-foreground">{t("labOrders.detail.noResults")}</p> : o.labResults.map((r) => <ResultBlock key={r.id} r={r} onFollowUp={(x) => { setFollow(x); setWhen(""); }} followUpDisabled={Boolean(r.followUpAppointmentId)} />)}
        </CardContent>
      </Card>

      <LabTrendPanel patientId={o.patientId} />

      <Card>
        <CardHeader><CardTitle className="text-base">{t("labOrders.detail.versions")}</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm" data-testid="lab-versions">
            {o.labSnapshots.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t("labOrders.detail.version", { v: s.version })}</span>
                <Badge variant={s.status === "ISSUED" && !s.expired ? "secondary" : "muted"}>{s.expired ? t("labOrders.status.expired") : t(`labOrders.status.${s.status.toLowerCase()}`)}</Badge>
                <span className="text-muted-foreground" dir="ltr">{t("labOrders.detail.digest")}: {s.digestSha256.slice(0, 12)}</span>
                <span className="text-muted-foreground" dir="ltr">{t("labOrders.detail.validUntil")}: {s.validUntil.slice(0, 10)}</span>
                <span className={s.integrityOk ? "text-muted-foreground" : "font-medium text-destructive"}>{s.integrityOk ? t("labOrders.detail.integrityOk") : t("labOrders.detail.integrityBad")}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">{t("labOrders.composer.trustNote")}</p>
        </CardContent>
      </Card>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("labOrders.detail.cancel")}</DialogTitle><DialogDescription>{t("labOrders.detail.cancelReason")}</DialogDescription></DialogHeader>
          <select className={nativeSelectClassName} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} data-testid="lab-cancel-code">
            {["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"].map((c) => <option key={c} value={c}>{t(`labOrders.reason.${c}`)}</option>)}
          </select>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} data-testid="lab-cancel-reason" />
          <DialogFooter>
            <Button variant="destructive" disabled={reason.trim().length < 3 || m.cancel.isPending} data-testid="lab-cancel-confirm" onClick={() => m.cancel.mutate({ id: o.id, reasonCode, reason: reason.trim() }, { onSuccess: () => { toast.success(t("labOrders.detail.cancelled")); setCancelOpen(false); }, onError: fail })}>{t("labOrders.detail.cancelConfirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={amendOpen} onOpenChange={setAmendOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{t("labOrders.detail.amend")}</DialogTitle></DialogHeader>
          <LabOrderComposer
            clinicId={o.clinicId} patientId={o.patientId}
            amend={{ orderId: o.id, priority: o.labPriority ?? "ROUTINE", collectionType: o.collectionType ?? "EITHER", clinicalInfo: o.clinicalInfo ?? "", tests: o.items.map((i) => ({ key: i.id, catalogItemId: i.catalogItemId ?? undefined, nameEn: i.nameEn, nameAr: i.nameAr, loincNum: i.loincNum, mapped: !i.unmapped })) }}
            onDone={() => setAmendOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(follow)} onOpenChange={(v) => !v && setFollow(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("labOrders.detail.followUp")}</DialogTitle><DialogDescription>{t("labOrders.detail.followUpWhen")}</DialogDescription></DialogHeader>
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="lab-followup-when" dir="ltr" />
          <DialogFooter>
            <Button disabled={!when || !me?.id || m.followUp.isPending} data-testid="lab-followup-book" onClick={() => follow && me?.id && m.followUp.mutate({ importId: follow.id, clinicId: o.clinicId, patientId: o.patientId, clinicianId: me.id, startsAt: new Date(when).toISOString() }, { onSuccess: () => { toast.success(t("labOrders.detail.followUpDone")); setFollow(null); }, onError: (e) => toast.error((e as Error).message || t("labOrders.errors.generic")) })}>{t("labOrders.detail.followUpBook")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {cur ? null : null}
    </div>
  );
}
