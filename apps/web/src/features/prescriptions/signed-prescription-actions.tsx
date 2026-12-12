import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Ban, History, MessageCircle, Printer, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Feature } from "@/features/flags/feature";
import { ApiError, apiGet, apiPost } from "@/lib/http";
import { generatePrescriptionPng } from "@/lib/prescription-image";
import { loadPrescriptionBranding } from "@/lib/prescription-branding";
import { printedItemLabel, type PrintedRxResponse } from "@/lib/prescription-print";
import { ErxNoticesList } from "./erx-notices-list";
import { RxDoctorWorkspace } from "./rx-doctor-workspace";
import { rxWorkspaceV2Enabled } from "./rx-trust-model";
import { cancelBody, cancelFormValid, RX_CANCEL_REASON_CODES, rxCanAct, rxPanelState, type RxCancelReasonCode, type RxStateDto } from "./rx-state";

function errorCode(e: unknown): string | null {
  if (e instanceof ApiError && e.body && typeof e.body === "object") {
    const body = e.body as { errorCode?: string };
    return body.errorCode ?? null;
  }
  return null;
}

function openPrintWindow(imageUrl: string, title: string): boolean {
  const win = window.open("", "_blank");
  if (!win) return false;
  const safeTitle = title.replace(/[<>&"]/g, "");
  win.document.write(`<!DOCTYPE html><html><head><title>${safeTitle}</title>
<style>@page{margin:10mm}body{margin:0;display:flex;justify-content:center;align-items:flex-start}
img{max-width:100%;height:auto}</style></head>
<body><img src="${imageUrl}" alt="" onload="window.print();window.onafterprint=function(){window.close()}"/></body></html>`);
  win.document.close();
  return true;
}

type Props = { encounterId: string; clinicId: string; /** Changes when the visit is amended or re-signed so the prescription state is read again. */ stamp?: string };

/** CL-03: print a signed Rx with a pharmacy verification QR, or send it to the patient on WhatsApp. */
export function SignedPrescriptionActions({ encounterId, clinicId, stamp }: Props) {
  const { t, i18n } = useTranslation();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelCode, setCancelCode] = useState<RxCancelReasonCode | null>(null);
  const [cancelStep, setCancelStep] = useState<"form" | "confirm">("form");
  const qc = useQueryClient();
  const stateQuery = useQuery({
    queryKey: ["rx-state", encounterId, stamp ?? ""],
    queryFn: () => apiGet<RxStateDto>(`/api/v1/encounters/${encounterId}/prescription/state`),
  });
  const rxState = rxPanelState(stateQuery.data);
  const canAct = rxCanAct(rxState);
  const latest = stateQuery.data?.versions[0];
  const fmt = (iso: string) => new Date(iso).toLocaleString(i18n.language);
  const closeCancel = (open: boolean) => {
    setCancelOpen(open);
    if (!open) {
      setCancelStep("form");
      setCancelCode(null);
      setCancelReason("");
    }
  };
  const warnIfNeeded = (r: { warnings?: { code: string }[] }) => {
    if (r.warnings?.some((w) => w.code === "PRACTITIONER_NOT_VERIFIED")) toast.warning(t("erx.prescriberNotVerifiedWarn"));
  };

  const describe = (e: unknown): string => {
    const code = errorCode(e);
    if (code === "RX_NOT_SIGNED") return t("rxShare.errorNotSigned");
    if (code === "RX_EMPTY") return t("rxShare.errorEmpty");
    if (code === "RX_CANCELLED") return t("rxShare.errorCancelled");
    if (code === "RX_AMENDED_RESIGN_REQUIRED") return t("rxShare.errorAmended");
    if (code === "PRACTITIONER_NOT_VERIFIED") return t("erx.prescriberNotVerified");
    if (code === "RX_NO_PHONE") return t("rxShare.errorNoPhone");
    if (code === "MESSAGING_CONSENT_REQUIRED" || code === "SAMPLE_PATIENT_NO_MESSAGES") return t("rxShare.errorConsent");
    return e instanceof Error ? e.message : String(e);
  };

  const printMutation = useMutation({
    mutationFn: async () => {
      const rx = await apiPost<PrintedRxResponse>(`/api/v1/encounters/${encounterId}/prescription/print`, {});
      const rtl = i18n.language === "ar";
      const branding = await loadPrescriptionBranding(clinicId, rtl ? "ar" : "en");
      const blob = await generatePrescriptionPng({
        clinicName: rtl ? rx.clinicNameAr || rx.clinicNameEn : rx.clinicNameEn,
        patientName: rx.patientName,
        date: new Date(rx.signedAt),
        medications: rx.items.map((item, idx) => ({
          id: String(idx),
          drugName: printedItemLabel(item),
          dosage: item.dosage,
          route: null,
          frequency: item.frequency,
          duration: item.duration,
          instructions: item.instructionsAr ?? item.instructions,
        })),
        physicianName: rx.doctorName,
        rtl,
        branding,
        qrPayload: rx.verifyUrl ?? undefined,
        labels: {
          title: t("encounters.generatedPrescription"),
          patient: t("encounters.patient"),
          mrn: t("patients.mrn"),
          date: t("expenses.date"),
          medications: t("encounters.medications"),
          signature: t("encounters.prescriptionSignature", "Physician"),
        },
      });
      warnIfNeeded(rx);
      return URL.createObjectURL(blob);
    },
    onSuccess: (url) => {
      if (!openPrintWindow(url, t("rxShare.printTitle"))) toast.error(t("encounters.printBlocked"));
    },
    onError: (e) => toast.error(describe(e)),
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      apiPost<{ outboundMessageId: string; status: string; warnings?: { code: string }[] }>(`/api/v1/encounters/${encounterId}/prescription/send`, {}),
    onSuccess: (r) => {
      toast.success(t("rxShare.sent"));
      warnIfNeeded(r);
    },
    onError: (e) => toast.error(describe(e)),
  });

  const handoffMutation = useMutation({
    mutationFn: () => apiPost<{ alreadyHandedOff: boolean }>(`/api/v1/encounters/${encounterId}/prescription/handoff`, {}),
    onSuccess: (r) => {
      toast.success(r.alreadyHandedOff ? t("rxShare.alreadyHandedOff", "Already sent to a pharmacy") : t("rxShare.handedOff", "Prescription sent to the pharmacy"));
      void qc.invalidateQueries({ queryKey: ["rx-state", encounterId] });
    },
    onError: (e) =>
      toast.error(
        errorCode(e) === "RX_HANDOFF_NO_CONSENT"
          ? t("rxShare.handoffNoConsent", "The patient has not consented to share prescriptions with a pharmacy.")
          : describe(e),
      ),
  });

  const cancelMutation = useMutation({
    mutationFn: () => {
      if (!cancelCode) throw new Error("reason code required");
      return apiPost<{ cancelled: boolean }>(`/api/v1/encounters/${encounterId}/prescription/cancel`, cancelBody(cancelCode, cancelReason));
    },
    onSuccess: () => {
      toast.success(t("rxShare.cancelled"));
      closeCancel(false);
      void qc.invalidateQueries({ queryKey: ["rx-state", encounterId] });
      void qc.invalidateQueries({ queryKey: ["encounter", encounterId] });
    },
    onError: (e) => toast.error(describe(e)),
  });

  const tone = rxState === "CANCELLED" ? "danger" : rxState === "SUPERSEDED" ? "warn" : "good";
  const Icon = rxState === "ISSUED" || rxState === "NONE" ? ShieldCheck : ShieldAlert;
  const nextVersion = (latest?.version ?? 1) + 1;
  const statusLabel = (status: "ISSUED" | "SUPERSEDED" | "CANCELLED") => t(`rxShare.status.${status}`);

  return (
    <div className="kx-callout flex-col" data-tone={tone} data-testid="signed-rx-actions" data-rx-state={rxState}>
      <div className="flex items-start gap-2.5">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${rxState === "ISSUED" || rxState === "NONE" ? "text-[hsl(var(--success))]" : rxState === "CANCELLED" ? "text-[hsl(var(--danger-text))]" : "text-[hsl(var(--warning))]"}`} aria-hidden />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {t("rxShare.title")}
            {latest ? (
              <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium" data-testid="rx-state-badge" data-state={rxState}>
                {t("rxShare.versionLabel", { n: latest.version })} · {rxState === "SUPERSEDED" ? statusLabel("SUPERSEDED") : statusLabel(latest.status)}
              </span>
            ) : null}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="rx-state-hint">
            {rxState === "CANCELLED"
              ? t("rxShare.stateCancelled")
              : rxState === "SUPERSEDED"
                ? t("rxShare.stateSuperseded", { n: nextVersion })
                : t("rxShare.hint")}
          </p>
          {rxState === "CANCELLED" && latest?.cancelReason ? (
            <p className="mt-1 text-xs" data-testid="rx-state-cancel-reason">
              {t("rxShare.cancelReasonShown", { reason: latest.cancelReason })}
            </p>
          ) : null}
        </div>
      </div>
      <ErxNoticesList encounterId={encounterId} />
      {rxWorkspaceV2Enabled(import.meta.env as Record<string, string | undefined>) ? <RxDoctorWorkspace encounterId={encounterId} /> : null}
      {stateQuery.data && stateQuery.data.versions.length > 0 ? (
        <div className="w-full">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <History className="h-3.5 w-3.5" aria-hidden />
            {t("rxShare.historyTitle")}
          </p>
          <ol className="mt-1 space-y-1" data-testid="rx-version-list" aria-label={t("rxShare.historyTitle")}>
            {stateQuery.data.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap items-center gap-x-2 rounded-md border border-border/60 bg-background px-2 py-1 text-xs" data-testid={`rx-version-${v.version}`} data-status={v.status}>
                <span className="font-medium">{t("rxShare.versionLabel", { n: v.version })}</span>
                <span>{statusLabel(v.status)}</span>
                <span className="text-muted-foreground">
                  {v.status === "CANCELLED" && v.cancelledAt
                    ? fmt(v.cancelledAt)
                    : v.status === "SUPERSEDED" && v.supersededAt
                      ? t("rxShare.supersededAt", { at: fmt(v.supersededAt) })
                      : fmt(v.issuedAt)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {canAct ? (
        <div className="flex w-full flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={printMutation.isPending} onClick={() => printMutation.mutate()}>
            <Printer className="h-3.5 w-3.5" aria-hidden />
            {t("rxShare.print")}
          </Button>
          <Button type="button" size="sm" className="gap-1.5" disabled={sendMutation.isPending} onClick={() => sendMutation.mutate()}>
            <MessageCircle className="h-3.5 w-3.5" aria-hidden />
            {t("rxShare.sendToPatient")}
          </Button>
          <Feature flag="clinic.eprescription_handoff">
            <Button type="button" size="sm" variant="outline" disabled={handoffMutation.isPending} onClick={() => handoffMutation.mutate()}>
              {t("rxShare.sendToPharmacy", "Send to pharmacy")}
            </Button>
          </Feature>
          <Button type="button" size="sm" variant="outline" className="gap-1.5 text-destructive" data-testid="rx-cancel-open" onClick={() => setCancelOpen(true)}>
            <Ban className="h-3.5 w-3.5" aria-hidden />
            {t("rxShare.cancel")}
          </Button>
        </div>
      ) : null}
      <Dialog open={cancelOpen} onOpenChange={closeCancel}>
        <DialogContent data-testid="rx-cancel-dialog" data-step={cancelStep}>
          {cancelStep === "form" ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("rxShare.cancelTitle")}</DialogTitle>
                <DialogDescription>{t("rxShare.cancelHint")}</DialogDescription>
              </DialogHeader>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">{t("rxShare.reasonCodeLabel")}</legend>
                {RX_CANCEL_REASON_CODES.map((c) => (
                  <label key={c} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                    <input type="radio" name="rx-cancel-code" value={c} checked={cancelCode === c} onChange={() => setCancelCode(c)} data-testid={`rx-cancel-code-${c}`} className="h-4 w-4" />
                    {t(`rxShare.reasonCode.${c}`)}
                  </label>
                ))}
              </fieldset>
              <div className="space-y-1">
                <label htmlFor="rx-cancel-reason" className="text-sm font-medium">{t("rxShare.cancelReason")}</label>
                <Textarea id="rx-cancel-reason" value={cancelReason} maxLength={500} onChange={(e) => setCancelReason(e.target.value)} data-testid="rx-cancel-reason" />
                <p className="text-xs text-muted-foreground">{t("rxShare.reasonStaysHere")}</p>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => closeCancel(false)}>
                  {t("common.cancel", "Cancel")}
                </Button>
                <Button type="button" variant="destructive" disabled={!cancelFormValid(cancelCode, cancelReason)} onClick={() => setCancelStep("confirm")} data-testid="rx-cancel-review">
                  {t("rxShare.cancelReview")}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("rxShare.confirmTitle")}</DialogTitle>
                <DialogDescription>{t("rxShare.confirmIntro")}</DialogDescription>
              </DialogHeader>
              <ul className="list-disc space-y-1.5 ps-5 text-sm" data-testid="rx-cancel-consequences">
                <li>{t("rxShare.confirmQr")}</li>
                <li>{stateQuery.data?.sentToPharmacy ? t("rxShare.confirmPharmacyTold") : t("rxShare.confirmNotSent")}</li>
                <li>{t("rxShare.confirmDispensed")}</li>
                <li>{t("rxShare.confirmReasonScope")}</li>
                <li>{t("rxShare.confirmFinal")}</li>
              </ul>
              <p className="rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-sm" data-testid="rx-cancel-summary">
                {cancelCode ? t(`rxShare.reasonCode.${cancelCode}`) : ""}
              </p>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setCancelStep("form")} disabled={cancelMutation.isPending}>
                  {t("rxShare.cancelBack")}
                </Button>
                <Button type="button" variant="destructive" disabled={cancelMutation.isPending || !cancelFormValid(cancelCode, cancelReason)} onClick={() => cancelMutation.mutate()} data-testid="rx-cancel-confirm">
                  {t("rxShare.cancelConfirm")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
