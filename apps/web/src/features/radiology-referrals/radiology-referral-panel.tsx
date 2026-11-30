import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { bodyOf, errorCodeOf, MODALITIES, useRadiologyMutations, useRadiologyReferrals, type Laterality, type Modality, type RadExam, type RadPriority, type RadiologyReferralRow } from "./radiology-referrals-api";

type ComposerProps = {
  clinicId: string;
  patientId: string;
  encounterId: string;
  /** Amend mode: an issued referral; fields start from it and Save calls amend (a new version). */
  amend?: RadiologyReferralRow;
  onDone: (r: { id: string; version?: number; verifyUrl?: string | null }) => void;
};

const LATERALITIES: Laterality[] = ["NA", "LEFT", "RIGHT", "BILATERAL"];
type ContrastChoice = "unset" | "with" | "without";
type DraftExam = { key: string; nameEn: string; bodyRegion: string; laterality: Laterality; contrast: ContrastChoice };

const toDraft = (e: RadExam, i: number): DraftExam => ({ key: `e${i}`, nameEn: e.nameEn, bodyRegion: e.bodyRegion ?? "", laterality: e.laterality ?? "NA", contrast: e.contrast === true ? "with" : e.contrast === false ? "without" : "unset" });
const toBody = (e: DraftExam): RadExam => ({ nameEn: e.nameEn.trim(), ...(e.bodyRegion.trim() ? { bodyRegion: e.bodyRegion.trim() } : {}), laterality: e.laterality, ...(e.contrast === "unset" ? {} : { contrast: e.contrast === "with" }) });

export function RadiologyReferralComposer({ clinicId, patientId, encounterId, amend, onDone }: ComposerProps) {
  const { t } = useTranslation();
  const m = useRadiologyMutations();
  const [modality, setModality] = useState<Modality>(amend?.modality ?? "XR");
  const [priority, setPriority] = useState<RadPriority>(amend?.priority ?? "ROUTINE");
  const [exams, setExams] = useState<DraftExam[]>(amend ? amend.exams.map(toDraft) : [{ key: "e0", nameEn: "", bodyRegion: "", laterality: "NA", contrast: "unset" }]);
  const [info, setInfo] = useState(amend?.clinicalInfo ?? "");
  const [centre, setCentre] = useState(amend?.preferredCentreName ?? "");
  const [dup, setDup] = useState<string[] | null>(null);
  const pendingDraft = useRef("");
  const seq = useRef(exams.length);

  const filled = exams.filter((e) => e.nameEn.trim().length >= 2);
  const details = () => ({ modality, priority, clinicalInfo: info.trim() || undefined, exams: filled.map(toBody), ...(centre.trim() ? { preferredCentreId: centre.trim(), preferredCentreName: centre.trim() } : {}) });

  function fail(e: unknown) {
    const code = errorCodeOf(e);
    if (code === "RADIOLOGY_REFERRAL_DUPLICATE") {
      const d = (bodyOf(e).duplicates as { overlap: string[] }[] | undefined) ?? [];
      setDup([...new Set(d.flatMap((x) => x.overlap))]);
      return;
    }
    const known = code ? t(`radiologyReferrals.errors.${code}`, { defaultValue: "" }) : "";
    toast.error(known || t("radiologyReferrals.errors.generic"));
  }

  async function submit(issue: boolean, acknowledgeDuplicates = false) {
    setDup(null);
    if (!filled.length) return toast.error(t("radiologyReferrals.composer.noExams"));
    try {
      if (amend) {
        const r = await m.amend.mutateAsync({ id: amend.id, body: { ...details(), acknowledgeDuplicates } });
        toast.success(t("radiologyReferrals.composer.amended", { v: r.version }));
        onDone({ id: amend.id, version: r.version, verifyUrl: r.verifyUrl });
        return;
      }
      const draft = pendingDraft.current ? { id: pendingDraft.current } : await m.create.mutateAsync({ clinicId, patientId, encounterId, ...details() });
      if (!issue) {
        toast.success(t("radiologyReferrals.composer.drafted"));
        onDone({ id: draft.id });
        return;
      }
      try {
        const r = await m.issue.mutateAsync({ id: draft.id, acknowledgeDuplicates });
        toast.success(t("radiologyReferrals.composer.issued", { v: r.version }));
        onDone({ id: draft.id, version: r.version, verifyUrl: r.verifyUrl });
      } catch (e) {
        fail(e);
        // the draft stays so the doctor can fix the problem (or confirm a duplicate) and issue it from the list
        if (errorCodeOf(e) === "RADIOLOGY_REFERRAL_DUPLICATE") pendingDraft.current = draft.id;
        else onDone({ id: draft.id });
      }
    } catch (e) {
      fail(e);
    }
  }

  const busy = m.create.isPending || m.issue.isPending || m.amend.isPending;
  const upd = (key: string, patch: Partial<DraftExam>) => setExams((a) => a.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-4" data-testid="radiology-referral-composer">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("radiologyReferrals.composer.modality")}</span>
          <select className={nativeSelectClassName} value={modality} onChange={(e) => setModality(e.target.value as Modality)} data-testid="rad-modality">
            {MODALITIES.map((x) => <option key={x} value={x}>{t(`radiologyReferrals.modality.${x}`)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("radiologyReferrals.composer.priority")}</span>
          <select className={nativeSelectClassName} value={priority} onChange={(e) => setPriority(e.target.value as RadPriority)} data-testid="rad-priority">
            {(["ROUTINE", "URGENT", "STAT"] as const).map((x) => <option key={x} value={x}>{t(`radiologyReferrals.priority.${x}`)}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t("radiologyReferrals.composer.exams")}</legend>
        {exams.map((e, i) => (
          <div key={e.key} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-12" data-testid={`rad-exam-${i}`}>
            <Input className="sm:col-span-12" aria-label={t("radiologyReferrals.composer.examName")} placeholder={t("radiologyReferrals.composer.examName")} value={e.nameEn} maxLength={200} onChange={(ev) => upd(e.key, { nameEn: ev.target.value })} data-testid={`rad-exam-name-${i}`} />
            <Input className="sm:col-span-5" aria-label={t("radiologyReferrals.composer.region")} placeholder={t("radiologyReferrals.composer.region")} value={e.bodyRegion} maxLength={120} onChange={(ev) => upd(e.key, { bodyRegion: ev.target.value })} />
            <select className={`${nativeSelectClassName} sm:col-span-3`} aria-label={t("radiologyReferrals.composer.laterality")} value={e.laterality} onChange={(ev) => upd(e.key, { laterality: ev.target.value as Laterality })}>
              {LATERALITIES.map((l) => <option key={l} value={l}>{t(`radiologyReferrals.laterality.${l}`)}</option>)}
            </select>
            <select className={`${nativeSelectClassName} sm:col-span-3`} aria-label={t("radiologyReferrals.composer.contrast")} value={e.contrast} onChange={(ev) => upd(e.key, { contrast: ev.target.value as ContrastChoice })}>
              {(["unset", "with", "without"] as const).map((c) => <option key={c} value={c}>{t(`radiologyReferrals.contrastOpt.${c}`)}</option>)}
            </select>
            <Button type="button" size="sm" variant="ghost" className="sm:col-span-1" disabled={exams.length === 1} aria-label={t("radiologyReferrals.composer.remove")} onClick={() => setExams((a) => a.filter((x) => x.key !== e.key))}>×</Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" disabled={exams.length >= 20} onClick={() => setExams((a) => [...a, { key: `e${seq.current++}`, nameEn: "", bodyRegion: "", laterality: "NA", contrast: "unset" }])} data-testid="rad-add-exam">{t("radiologyReferrals.composer.addExam")}</Button>
      </fieldset>

      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("radiologyReferrals.composer.clinicalInfo")}</span>
        <Textarea value={info} maxLength={500} onChange={(e) => setInfo(e.target.value)} rows={2} data-testid="rad-clinical-info" />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t("radiologyReferrals.composer.centre")}</span>
        <Input value={centre} maxLength={200} onChange={(e) => setCentre(e.target.value)} className="max-w-sm" />
      </label>

      {dup ? (
        <div role="alert" className="rounded-md border border-border bg-muted p-3 text-sm" data-testid="rad-problem-dup">
          <p className="font-medium">{t("radiologyReferrals.composer.duplicateTitle")}</p>
          <p className="mt-1">{dup.join(", ")}</p>
          <Button type="button" size="sm" className="mt-2" onClick={() => void submit(true, true)} data-testid="rad-issue-anyway">{t("radiologyReferrals.composer.duplicateConfirm")}</Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void submit(true)} disabled={busy || !filled.length} data-testid="rad-issue">{amend ? t("radiologyReferrals.composer.amendSave") : t("radiologyReferrals.composer.saveIssue")}</Button>
        {!amend ? <Button type="button" variant="outline" onClick={() => void submit(false)} disabled={busy || !filled.length} data-testid="rad-save-draft">{t("radiologyReferrals.composer.saveDraft")}</Button> : null}
        <span className="text-xs text-muted-foreground">{t("radiologyReferrals.composer.trustNote")}</span>
      </div>
    </div>
  );
}

const CANCEL_CODES = ["ISSUED_IN_ERROR", "CLINICAL_CHANGE", "PATIENT_REQUEST", "DUPLICATE", "OTHER"] as const;

/** The doctor's list of referrals for one visit: issue a draft, amend (new version), cancel (two steps, closed reason code), and the one-time patient reference. */
export function RadiologyReferralPanel({ encounterId, clinicId, patientId }: { encounterId: string; clinicId: string; patientId: string }) {
  const { t } = useTranslation();
  const list = useRadiologyReferrals(encounterId);
  const m = useRadiologyMutations();
  const [composerOpen, setComposerOpen] = useState(false);
  const [amending, setAmending] = useState<RadiologyReferralRow | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<RadiologyReferralRow | null>(null);
  const [code, setCode] = useState<(typeof CANCEL_CODES)[number]>("CLINICAL_CHANGE");
  const [note, setNote] = useState("");

  const done = (r: { verifyUrl?: string | null }) => {
    setComposerOpen(false);
    setAmending(null);
    if (r.verifyUrl) setReference(r.verifyUrl);
  };
  async function issueDraft(row: RadiologyReferralRow) {
    try {
      const r = await m.issue.mutateAsync({ id: row.id });
      toast.success(t("radiologyReferrals.composer.issued", { v: r.version }));
      if (r.verifyUrl) setReference(r.verifyUrl);
    } catch (e) {
      const c = errorCodeOf(e);
      toast.error((c && t(`radiologyReferrals.errors.${c}`, { defaultValue: "" })) || t("radiologyReferrals.errors.generic"));
    }
  }
  async function confirmCancel() {
    if (!cancelling) return;
    try {
      await m.cancel.mutateAsync({ id: cancelling.id, reasonCode: code, reason: note.trim() });
      toast.success(t("radiologyReferrals.cancel.done"));
      setCancelling(null);
      setNote("");
    } catch (e) {
      const c = errorCodeOf(e);
      toast.error((c && t(`radiologyReferrals.errors.${c}`, { defaultValue: "" })) || t("radiologyReferrals.errors.generic"));
    }
  }

  const rows = list.data ?? [];
  return (
    <div className="space-y-3 rounded-md border border-border p-3" data-testid="radiology-referral-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{t("radiologyReferrals.title")}</span>
        <Button type="button" size="sm" variant="outline" data-testid="rad-referral-toggle" onClick={() => { setAmending(null); setComposerOpen((v) => !v); }}>
          {composerOpen && !amending ? t("common.close", "Close") : t("radiologyReferrals.newReferral")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("radiologyReferrals.intro")}</p>

      {composerOpen || amending ? (
        <RadiologyReferralComposer clinicId={clinicId} patientId={patientId} encounterId={encounterId} amend={amending ?? undefined} onDone={done} />
      ) : null}

      {reference ? (
        <div className="rounded-md border border-border bg-muted p-3 text-sm" role="status" data-testid="rad-reference">
          <p className="font-medium">{t("radiologyReferrals.reference.title")}</p>
          <p className="text-muted-foreground">{t("radiologyReferrals.reference.note")}</p>
          <p className="mt-1 break-all" dir="ltr">{reference}</p>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(reference); toast.success(t("radiologyReferrals.reference.copied")); }}>{t("radiologyReferrals.reference.copy")}</Button>
            <Button type="button" size="sm" onClick={() => setReference(null)}>{t("radiologyReferrals.reference.close")}</Button>
          </div>
        </div>
      ) : null}

      {list.isPending ? null : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("radiologyReferrals.empty")}</p>
      ) : (
        <ul className="space-y-2 text-sm" data-testid="rad-referral-list">
          {rows.map((r) => {
            const expired = r.snapshot?.expired === true;
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2" data-testid={`rad-referral-${r.id}`} data-status={r.status}>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{t(`radiologyReferrals.modality.${r.modality}`)}</Badge>
                    <Badge variant={r.status === "CANCELLED" || expired ? "muted" : r.status === "DRAFT" ? "outline" : "secondary"}>{expired ? t("radiologyReferrals.status.expired") : t(`radiologyReferrals.status.${r.status}`)}</Badge>
                    {r.version > 0 ? <span className="text-xs text-muted-foreground">{t("radiologyReferrals.list.version", { v: r.version })}</span> : null}
                    {r.snapshot && r.status === "ISSUED" ? <span className="text-xs text-muted-foreground">{t("radiologyReferrals.list.validUntil", { d: r.snapshot.validUntil.slice(0, 10) })}</span> : null}
                  </div>
                  <p>{r.exams.map((e) => e.nameEn).join(", ")}</p>
                </div>
                <div className="flex gap-2">
                  {r.status === "DRAFT" ? <Button type="button" size="sm" onClick={() => void issueDraft(r)} data-testid={`rad-issue-${r.id}`}>{t("radiologyReferrals.composer.saveIssue")}</Button> : null}
                  {r.status === "ISSUED" ? <Button type="button" size="sm" variant="outline" onClick={() => { setComposerOpen(false); setAmending(r); }}>{t("radiologyReferrals.list.amend")}</Button> : null}
                  {r.status !== "CANCELLED" ? <Button type="button" size="sm" variant="ghost" onClick={() => setCancelling(r)} data-testid={`rad-cancel-${r.id}`}>{t("radiologyReferrals.list.cancel")}</Button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={Boolean(cancelling)} onOpenChange={(o) => { if (!o) setCancelling(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("radiologyReferrals.cancel.title")}</DialogTitle>
            <DialogDescription>{t("radiologyReferrals.cancel.body")}</DialogDescription>
          </DialogHeader>
          <label className="space-y-1 text-sm">
            <span className="font-medium">{t("radiologyReferrals.cancel.reasonCode")}</span>
            <select className={nativeSelectClassName} value={code} onChange={(e) => setCode(e.target.value as (typeof CANCEL_CODES)[number])} data-testid="rad-cancel-code">
              {CANCEL_CODES.map((c) => <option key={c} value={c}>{t(`radiologyReferrals.cancel.codes.${c}`)}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">{t("radiologyReferrals.cancel.reasonNote")}</span>
            <Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} rows={2} data-testid="rad-cancel-note" />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCancelling(null)}>{t("radiologyReferrals.cancel.back")}</Button>
            <Button type="button" variant="destructive" disabled={note.trim().length < 3 || m.cancel.isPending} onClick={() => void confirmCancel()} data-testid="rad-cancel-confirm">{t("radiologyReferrals.cancel.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
