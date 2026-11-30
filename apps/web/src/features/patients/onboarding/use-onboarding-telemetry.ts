import { useCallback, useEffect, useRef } from "react";
import { postWizardEvent, type WizardEvent } from "./onboarding-api";

type Channel = WizardEvent["channel"];

/**
 * Reports how a staff registration went (channel, stage, timing, match outcome, correction) to the onboarding analytics feed.
 * It sends NO patient data and never blocks or fails the registration. STARTED fires on the first thing staff enter (opening and closing an empty form is not an attempt),
 * COMPLETED on a save or on "use this patient", ABANDONED when the dialog closes after STARTED without either.
 */
export function useOnboardingTelemetry(open: boolean, clinicId: string | undefined) {
  const startedAt = useRef<number | null>(null);
  const finished = useRef(false);
  const channel = useRef<Channel>("MANUAL");
  const corrected = useRef(false);
  const outcome = useRef<string | undefined>(undefined);
  const touched = useRef(false);
  const clinic = useRef(clinicId);
  useEffect(() => { clinic.current = clinicId; }, [clinicId]);

  const send = useCallback((e: Omit<WizardEvent, "channel" | "clinicId"> & { channel?: Channel }) => {
    void postWizardEvent({ channel: channel.current, ...(clinic.current ? { clinicId: clinic.current } : {}), ...e }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (open) {
      startedAt.current = null; finished.current = false; channel.current = "MANUAL"; corrected.current = false; outcome.current = undefined; touched.current = false;
      return;
    }
    if (startedAt.current !== null && !finished.current && touched.current) send({ stage: "ABANDONED", durationMs: Date.now() - startedAt.current, matchOutcome: outcome.current, corrected: corrected.current || undefined });
    startedAt.current = null;
  }, [open, send]);

  const start = useCallback(() => {
    if (touched.current) return;
    touched.current = true;
    startedAt.current = Date.now();
    send({ stage: "STARTED" });
  }, [send]);

  return {
    markTyped: start,
    markDraft: useCallback((source: "VOICE_TRANSCRIPT_UNCONFIRMED" | "OCR_UNCONFIRMED") => { if (!touched.current) channel.current = source === "OCR_UNCONFIRMED" ? "ID_SCAN" : "VOICE"; /* a registration already started by typing keeps its channel so STARTED and COMPLETED agree */ start(); }, [start]),
    markCorrected: useCallback(() => { corrected.current = true; }, []),
    setOutcome: useCallback((o: string | undefined) => { outcome.current = o; }, []),
    completed: useCallback((opts: { created: boolean; duplicateConfirmed?: boolean }) => {
      finished.current = true;
      send({ stage: "COMPLETED", durationMs: startedAt.current ? Date.now() - startedAt.current : undefined, matchOutcome: outcome.current, corrected: channel.current === "MANUAL" ? undefined : corrected.current, created: opts.created, duplicateConfirmed: opts.duplicateConfirmed });
    }, [send]),
    failed: useCallback(() => { send({ stage: "FAILED", durationMs: startedAt.current ? Date.now() - startedAt.current : undefined }); }, [send]),
  };
}
