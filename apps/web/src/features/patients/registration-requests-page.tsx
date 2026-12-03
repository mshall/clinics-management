import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { ApiError } from "@/lib/http";
import { apiErrorMessage } from "@/features/platform/platform-shared";
import { apiGet } from "@/lib/http";
import { ClinicRegistrationLinksPanel } from "@/features/clinics/clinic-registration-links-panel";
import { decodeEgyptianNationalId } from "./identity/eg-national-id";
import {
  acceptSubmission,
  listLinks,
  listSubmissions,
  matchSubmission,
  rejectSubmission,
  splitFullName,
  type MatchCandidate,
  type SubmissionRow,
  type SubmissionStatus,
} from "./identity/identity-api";
import "./identity/identity-i18n";

const STATUSES: SubmissionStatus[] = ["PENDING_REVIEW", "ACCEPTED", "REJECTED", "EXPIRED"];

function codeOf(e: unknown): string | undefined {
  return e instanceof ApiError && e.body && typeof e.body === "object" ? (e.body as { code?: string }).code : undefined;
}

/**
 * G-XP-04 = 5A: reception manages the QR codes here (a receptionist has no branch settings page). Shown only when the API lets this user list
 * links for the chosen branch, so a receptionist whose access an admin revoked sees nothing (the API refuses too).
 */
function ReceptionQrCodes() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const clinics = useQuery({ queryKey: ["registration", "branches"], queryFn: () => apiGet<{ id: string; nameEn: string; nameAr?: string | null }[]>("/api/v1/clinics"), retry: false, staleTime: 5 * 60_000 });
  const [picked, setPicked] = useState<string>("");
  const clinicId = picked || clinics.data?.[0]?.id || "";
  const probe = useQuery({ queryKey: ["registration", "links", clinicId], queryFn: () => listLinks(clinicId), enabled: Boolean(clinicId), retry: false });
  if (!clinicId || !probe.isSuccess) return null;
  return (
    <div className="space-y-2" data-testid="reception-qr-codes">
      {(clinics.data?.length ?? 0) > 1 ? (
        <div className="flex items-center gap-2">
          <Label htmlFor="reception-qr-branch">{t("pid.links.branch")}</Label>
          <select id="reception-qr-branch" className={nativeSelectClassName} value={clinicId} onChange={(e) => setPicked(e.target.value)} data-testid="reception-qr-branch">
            {clinics.data!.map((c) => <option key={c.id} value={c.id}>{ar && c.nameAr ? c.nameAr : c.nameEn}</option>)}
          </select>
        </div>
      ) : null}
      <ClinicRegistrationLinksPanel clinicId={clinicId} canEdit />
    </div>
  );
}

/** Reception inbox for patient self-registrations. Accepting creates a NEW patient (normal create path) or links to ONE existing patient; nothing is merged. */
export function RegistrationRequestsPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const ar = i18n.language.startsWith("ar");
  const [status, setStatus] = useState<SubmissionStatus>("PENDING_REVIEW");
  const [createFor, setCreateFor] = useState<SubmissionRow | null>(null);
  const [rejectFor, setRejectFor] = useState<SubmissionRow | null>(null);
  const q = useQuery({ queryKey: ["registration", "submissions", status], queryFn: () => listSubmissions(status), retry: false });

  const refresh = () => qc.invalidateQueries({ queryKey: ["registration", "submissions"] });
  const reject = useMutation({
    mutationFn: (id: string) => rejectSubmission(id),
    onSuccess: async () => { toast.success(t("pid.inbox.rejected")); setRejectFor(null); await refresh(); },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  return (
    <div className="space-y-6" data-testid="registration-requests-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("pid.inbox.title")}</h1>
        <p className="text-muted-foreground">{t("pid.inbox.subtitle")}</p>
      </div>
      <ReceptionQrCodes />
      <div className="flex flex-wrap gap-2" role="tablist">
        {STATUSES.map((s) => (
          <Button key={s} type="button" role="tab" aria-selected={status === s} size="sm" variant={status === s ? "default" : "outline"} onClick={() => setStatus(s)}>
            {t(`pid.inbox.filter.${s}`)}
          </Button>
        ))}
      </div>
      {q.isError ? <p className="text-sm text-destructive">{t("pid.inbox.loadError")}</p> : null}
      {q.isSuccess && q.data.items.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="registration-requests-empty">{t("pid.inbox.empty")}</p> : null}
      <div className="space-y-4">
        {(q.data?.items ?? []).map((r) => (
          <SubmissionCard key={r.id} row={r} ar={ar} onCreate={() => setCreateFor(r)} onReject={() => setRejectFor(r)} onLinked={refresh} />
        ))}
      </div>
      <CreateFromRequestDialog row={createFor} onClose={() => setCreateFor(null)} onDone={async () => { setCreateFor(null); await refresh(); await qc.invalidateQueries({ queryKey: ["patients"] }); }} />
      <ConfirmDialog
        open={Boolean(rejectFor)}
        onOpenChange={(o) => { if (!o) setRejectFor(null); }}
        title={t("pid.inbox.reject")}
        description={t("pid.inbox.rejectConfirm")}
        confirmLabel={t("pid.inbox.reject")}
        cancelLabel={t("common.cancel", "Cancel")}
        pending={reject.isPending}
        onConfirm={() => rejectFor && reject.mutate(rejectFor.id)}
      />
    </div>
  );
}

function SubmissionCard({ row, ar, onCreate, onReject, onLinked }: { row: SubmissionRow; ar: boolean; onCreate: () => void; onReject: () => void; onLinked: () => void }) {
  const { t, i18n } = useTranslation();
  const pending = row.status === "PENDING_REVIEW";
  const [checked, setChecked] = useState(false);
  const m = useQuery({ queryKey: ["registration", "match", row.id], queryFn: () => matchSubmission(row.id), enabled: pending && checked, retry: false });
  const link = useMutation({
    mutationFn: (c: MatchCandidate) => acceptSubmission(row.id, { mode: "link", patientId: c.patientId }),
    onSuccess: () => { toast.success(t("pid.inbox.accepted")); onLinked(); },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const f = row.fields ?? {};
  const scrubbed = (f as { scrubbed?: boolean }).scrubbed === true;
  const when = new Date(row.createdAt).toLocaleString(i18n.language.startsWith("ar") ? "ar-EG" : "en-GB");
  return (
    <Card data-testid="registration-request" data-status={row.status}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{t("pid.inbox.code")} <span className="ltr-nums font-mono" data-testid="registration-request-code">{row.queueRef}</span></CardTitle>
          <Badge variant={pending ? "secondary" : "muted"}>{t(`pid.inbox.filter.${row.status}`)}</Badge>
        </div>
        <CardDescription>{t("pid.inbox.branch")}: {ar ? row.clinicNameAr || row.clinicNameEn : row.clinicNameEn} - {t("pid.inbox.received")}: <span className="ltr-nums">{when}</span></CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {scrubbed ? <p className="text-muted-foreground">{t("pid.inbox.scrubbed")}</p> : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {(["nameAr", "nameEn", "phone", "nationalId", "dob", "sex", "locality", "email"] as const).map((k) => f[k] ? (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{t(`pid.inbox.fields.${k}`)}</dt>
                <dd className={k === "phone" || k === "nationalId" || k === "dob" ? "ltr-nums" : undefined} dir={k === "phone" || k === "nationalId" ? "ltr" : undefined}>{k === "sex" ? t(f[k] === "female" ? "pid.inbox.female" : "pid.inbox.male") : f[k]}</dd>
              </div>
            ) : null)}
          </dl>
        )}
        {row.createdPatientId || row.matchedPatientId ? (
          <Button type="button" size="sm" variant="outline" asChild><Link to={`/patients/${row.createdPatientId ?? row.matchedPatientId}`}>{t("patients.viewExistingPatient", "View patient")}</Link></Button>
        ) : null}
        {pending ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setChecked(true)} data-testid="registration-request-check">{t("pid.inbox.check")}</Button>
              <Button type="button" size="sm" onClick={onCreate} data-testid="registration-request-register">{t("pid.inbox.registerNew")}</Button>
              <Button type="button" size="sm" variant="outline" onClick={onReject} data-testid="registration-request-reject">{t("pid.inbox.reject")}</Button>
            </div>
            {checked ? (
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3" data-testid="registration-request-matches">
                <p className="text-xs font-semibold">{t("pid.inbox.candidates")}</p>
                <p className="text-xs text-muted-foreground">{t("pid.fmtOnly")} {t("pid.inbox.linkHelp")}</p>
                {m.isFetching ? <p className="text-xs text-muted-foreground">{t("pid.match.checking")}</p> : null}
                {m.isError ? <p className="text-xs text-muted-foreground">{t("pid.match.error")}</p> : null}
                {m.isSuccess && m.data.candidates.length === 0 ? <p className="text-xs text-muted-foreground">{m.data.sufficient ? t("pid.match.none") : t("pid.match.insufficient")}</p> : null}
                <ul className="space-y-2">
                  {(m.data?.candidates ?? []).map((c) => (
                    <li key={c.patientId} className="space-y-1.5 rounded-md border border-border bg-background p-2.5" data-outcome={c.outcome}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{ar ? c.fullNameAr || c.fullNameEn : c.fullNameEn}</span>
                        <span className="flex items-center gap-2"><Badge variant="secondary">{t(`pid.match.outcome.${c.outcome}`)}</Badge><span className="ltr-nums text-xs text-muted-foreground">{t("pid.match.score", { value: c.score.toFixed(2) })}</span></span>
                      </div>
                      <p className="text-xs text-muted-foreground ltr-nums">{t("pid.match.mrn")} {c.mrn}{c.phoneMasked ? ` - ${c.phoneMasked}` : ""}{c.nationalIdMasked ? ` - ${c.nationalIdMasked}` : ""}{c.birthYear ? ` - ${t("pid.match.birthYear", { year: c.birthYear })}` : ""}</p>
                      <ul className="flex flex-wrap gap-1.5 text-xs">{c.reasons.map((r) => <li key={r.attribute} className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">{t(`pid.match.reason.${r.attribute}`, r.attribute)}: {t(`pid.match.result.${r.result}`)}</li>)}</ul>
                      <Button type="button" size="sm" disabled={link.isPending} onClick={() => link.mutate(c)} data-testid="registration-request-link">{t("pid.inbox.linkTo")}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Review form prefilled from the request. Saving uses the normal create path (all its checks: phone, national id, branch scope). */
function CreateFromRequestDialog({ row, onClose, onDone }: { row: SubmissionRow | null; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { t, i18n } = useTranslation();
  const f = row?.fields ?? {};
  const en = splitFullName(f.nameEn ?? "");
  const arN = splitFullName(f.nameAr ?? "");
  const [vals, setVals] = useState<{ rowId: string; v: Record<string, string> } | null>(null);
  const cur = row && vals?.rowId === row.id ? vals.v : null;
  const init: Record<string, string> = { firstNameEn: en.first || arN.first, lastNameEn: en.last || arN.last, firstNameAr: arN.first || en.first, lastNameAr: arN.last || en.last, phone: f.phone ?? "", nationalId: f.nationalId ?? "", dob: f.dob ?? "", gender: f.sex === "female" ? "F" : f.sex === "male" ? "M" : "M" };
  const v = cur ?? init;
  const set = (k: string, val: string) => setVals({ rowId: row!.id, v: { ...v, [k]: val } });
  const [shared, setShared] = useState(false);
  const [ack, setAck] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const [issueKind, setIssueKind] = useState<"phone" | "nid" | null>(null);
  const dec = v.nationalId ? decodeEgyptianNationalId(v.nationalId) : null;

  const save = useMutation({
    mutationFn: () => acceptSubmission(row!.id, {
      mode: "create",
      patient: {
        firstNameEn: v.firstNameEn.trim(), lastNameEn: v.lastNameEn.trim(), firstNameAr: v.firstNameAr.trim(), lastNameAr: v.lastNameAr.trim(),
        gender: v.gender, phone: v.phone.trim(), ...(v.nationalId.trim() ? { nationalId: v.nationalId.trim() } : {}), ...(v.dob ? { dob: v.dob } : {}),
        homeBranchId: row!.clinicId, acquisitionChannel: "OTHER", acquisitionOtherDetail: "Self-registration QR",
        ...(shared ? { sharedPhoneConfirmed: true } : {}), ...(ack ? { identityMismatchAcknowledged: true } : {}),
      },
    }),
    onSuccess: async () => { toast.success(t("pid.inbox.accepted")); setShared(false); setAck(false); setIssue(null); setVals(null); await onDone(); },
    onError: (e) => {
      const c = codeOf(e);
      if (c === "PHONE_IN_USE") {
        const ex = (e as ApiError).body as { existingPatient?: { firstNameEn: string; lastNameEn: string; mrn: string } };
        setIssueKind("phone");
        setIssue(t("pid.inbox.sharedPhoneBlocked", { name: `${ex.existingPatient?.firstNameEn ?? ""} ${ex.existingPatient?.lastNameEn ?? ""}`.trim(), mrn: ex.existingPatient?.mrn ?? "" }));
        setShared(false);
        return;
      }
      if (c === "NATIONAL_ID_DOB_MISMATCH") { setIssueKind("nid"); setIssue(t("pid.nid.dobMismatch")); return; }
      if (c === "NATIONAL_ID_SEX_MISMATCH") { setIssueKind("nid"); setIssue(t("pid.nid.sexMismatch")); return; }
      if (c === "NATIONAL_ID_INVALID") { setIssueKind(null); setIssue(`${t("pid.nid.invalid")} ${t("pid.fmtOnly")}`); return; }
      setIssueKind(null);
      setIssue(apiErrorMessage(e));
    },
  });
  const field = (k: string, label: string, opts: { dir?: "rtl" | "ltr"; type?: string } = {}) => (
    <div className="space-y-1.5"><Label>{label}</Label><Input value={v[k] ?? ""} dir={opts.dir} type={opts.type} className={opts.dir === "ltr" || opts.type === "date" ? "ltr-nums" : undefined} onChange={(e) => set(k, e.target.value)} /></div>
  );
  const valid = Boolean(v.firstNameEn.trim() && v.lastNameEn.trim() && v.firstNameAr.trim() && v.lastNameAr.trim() && v.phone.trim());
  return (
    <Dialog open={Boolean(row)} onOpenChange={(o) => { if (!o && !save.isPending) { setIssue(null); setShared(false); setAck(false); setVals(null); onClose(); } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="registration-create-dialog">
        <DialogHeader><DialogTitle>{t("pid.inbox.createTitle")}</DialogTitle><DialogDescription>{t("pid.inbox.createHint")}</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("firstNameEn", t("patients.firstNameEn"))}
          {field("lastNameEn", t("patients.lastNameEn"))}
          {field("firstNameAr", t("patients.firstNameAr"), { dir: "rtl" })}
          {field("lastNameAr", t("patients.lastNameAr"), { dir: "rtl" })}
          {field("phone", t("patients.phone"), { dir: "ltr" })}
          {field("nationalId", t("patients.nationalId"), { dir: "ltr" })}
          {field("dob", t("patients.dob"), { type: "date" })}
          <div className="space-y-1.5"><Label>{t("patients.gender")}</Label>
            <select className={nativeSelectClassName} value={v.gender} onChange={(e) => set("gender", e.target.value)}><option value="M">{t("patients.genderM")}</option><option value="F">{t("patients.genderF")}</option></select>
          </div>
        </div>
        {dec ? (
          <div className="rounded-lg border border-border bg-muted/20 p-2.5 text-xs" data-testid="nid-decoded">
            <p className="ltr-nums">{t("pid.nid.birth", { date: dec.birthDate })} - {t(`pid.nid.sex.${dec.sex}`)} - {t("pid.nid.gov", { name: i18n.language.startsWith("ar") ? dec.governorateAr : dec.governorateEn })}</p>
            <p className="text-muted-foreground">{t("pid.fmtOnly")}</p>
            {v.dob !== dec.birthDate ? <Button type="button" size="sm" variant="outline" className="mt-1.5" onClick={() => set("dob", dec.birthDate)}>{t("pid.nid.apply")}</Button> : null}
          </div>
        ) : null}
        {issue ? (
          <div className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-2.5 text-sm" role="alert" data-testid="registration-create-issue">
            <p>{issue}</p>
            {issueKind === "phone" ? (
              <Button type="button" size="sm" variant="outline" onClick={() => { setShared(true); setIssue(null); setIssueKind(null); }} data-testid="registration-shared-phone">{t("pid.sharedPhone.confirm")}</Button>
            ) : null}
            {issueKind === "nid" ? (
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />{t("pid.nid.acknowledge")}</label>
            ) : null}
          </div>
        ) : null}
        {shared ? <p className="text-xs text-muted-foreground">{t("pid.sharedPhone.hint")}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>{t("common.cancel", "Cancel")}</Button>
          <Button type="button" disabled={!valid || save.isPending} onClick={() => { setIssue(null); save.mutate(); }} data-testid="registration-create-save">{t("pid.inbox.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
