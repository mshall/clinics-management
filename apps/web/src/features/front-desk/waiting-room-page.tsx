import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { apiGet } from "@/lib/http";

type Lane = {
  clinicianName: string;
  roomLabel: string | null;
  nowServing: number | null;
  waitingTickets: number[];
  estimatedWaitMinutes: number | null;
};

type Board = {
  clinicName: string;
  lastCalledTicket: number | null;
  waiting: { ticketNumber: number | null }[];
  /** Present only when clinic.queue_display_v2 is ON. Tickets, clinician and room — no patient names. */
  displayLanes?: Lane[];
};

function chime() {
  try {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.frequency.value = 880;
    tone.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    tone.start();
    tone.stop(ctx.currentTime + 0.4);
    tone.onended = () => void ctx.close();
  } catch {
    /* the screen still updates if audio is blocked */
  }
}

export function WaitingRoomPage() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const clinicId = params.get("clinicId") ?? "";
  const q = useQuery({
    queryKey: ["front-desk", "board", clinicId],
    queryFn: () => apiGet<Board>(`/api/v1/front-desk/board?clinicId=${encodeURIComponent(clinicId)}`),
    enabled: Boolean(clinicId),
    refetchInterval: 5_000,
  });

  const lanes = q.data?.displayLanes;
  const ticket = q.data?.lastCalledTicket;
  const announced = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!lanes || ticket == null) return;
    if (announced.current === undefined) {
      announced.current = ticket;
      return;
    }
    if (announced.current === ticket) return;
    announced.current = ticket;
    chime();
    try {
      const arabic = i18n.language?.startsWith("ar");
      const utterance = new SpeechSynthesisUtterance(t("frontDesk.spokenTicket", { n: ticket }));
      utterance.lang = arabic ? "ar" : "en";
      speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
    } catch {
      /* spoken call is optional */
    }
  }, [lanes, ticket, i18n.language, t]);

  if (lanes) {
    return (
      <div className="flex min-h-screen flex-col bg-background p-6">
        <p className="text-center text-sm uppercase tracking-wide text-muted-foreground">{q.data?.clinicName ?? t("frontDesk.waitingScreen", "Waiting room")}</p>
        <div className="mt-6 grid flex-1 gap-4 sm:grid-cols-2">
          {lanes.map((lane) => (
            <section key={`${lane.clinicianName}-${lane.roomLabel ?? ""}`} className="rounded-xl border border-border p-4">
              <p className="text-sm text-muted-foreground">
                {lane.clinicianName}
                {lane.roomLabel ? ` · ${lane.roomLabel}` : ""}
              </p>
              <p className="mt-2 text-xs uppercase tracking-wide text-muted-foreground">{t("frontDesk.nowServing", "Now serving")}</p>
              <p className="font-mono text-6xl font-bold ltr-nums text-primary">{lane.nowServing != null ? `#${lane.nowServing}` : "—"}</p>
              <p className="mt-3 text-sm text-muted-foreground">
                {t("frontDesk.laneWaitingTickets", "Waiting")}
                {": "}
                <span className="font-mono ltr-nums text-foreground">{lane.waitingTickets.length ? lane.waitingTickets.map((n) => `#${n}`).join("  ") : "—"}</span>
              </p>
              {lane.estimatedWaitMinutes != null ? (
                <p className="mt-1 text-sm text-muted-foreground">{t("frontDesk.laneEst", { n: lane.estimatedWaitMinutes })}</p>
              ) : null}
            </section>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-8 text-center">
      <p className="text-sm uppercase tracking-wide text-muted-foreground">{q.data?.clinicName ?? t("frontDesk.waitingScreen", "Waiting room")}</p>
      <p className="mt-4 text-lg text-muted-foreground">{t("frontDesk.nowServing", "Now serving")}</p>
      <p className="mt-2 font-mono text-7xl font-bold ltr-nums text-primary sm:text-8xl">{ticket != null ? `#${ticket}` : "—"}</p>
      <p className="mt-8 text-sm text-muted-foreground">
        {t("frontDesk.inQueue", "In queue")}: {q.data?.waiting.length ?? 0}
      </p>
    </div>
  );
}
