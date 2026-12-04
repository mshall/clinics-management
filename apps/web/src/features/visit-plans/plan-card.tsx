import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Repeat } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { apiPost } from "@/lib/http";
import { StatusPill } from "@/features/nurse/nurse-shared";
import { fmtDate } from "@/features/nurse/nurse-shared-utils";

export type PlanRow = { id: string; title: string; status: "ACTIVE" | "PAUSED" | "ENDED"; startDate: string; visitsTotal: number; visitsDone: number; visitsRemaining: number; planKind?: string | null; location?: string | null; autoRenew?: boolean; periodEnd?: string | null; renewalNote?: string | null };

/** One plan: progress, kind, where, and for a subscription the renewal state with a way to stop it. */
export function PlanCard({ plan: p }: { plan: PlanRow }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const stop = useMutation({
    mutationFn: () => apiPost(`/api/v1/visit-plans/${p.id}/cancel-renewal`, {}),
    onSuccess: () => { toast.success(t("visitPlans.renewalStopped")); void qc.invalidateQueries({ queryKey: ["visit-plans"] }); void qc.invalidateQueries({ queryKey: ["nurse", "care-plans"] }); },
  });
  const tone = p.status === "ACTIVE" ? "ok" : p.status === "PAUSED" ? "warn" : "muted";
  return (
    <Card data-testid="visit-plan-card">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-base font-semibold leading-snug">{p.title}</p>
          <StatusPill tone={tone}>{t(`nurse.carePlans.status.${p.status}`)}</StatusPill>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {p.planKind ? <span className="rounded-full bg-muted px-2 py-0.5">{t(`visitPlans.kind.${p.planKind}`)}</span> : null}
          {p.location ? <span className="rounded-full bg-muted px-2 py-0.5">{p.location === "HOME" ? t("visitPlans.atHome") : t("visitPlans.atClinic")}</span> : null}
        </div>
        <div className="flex items-center gap-3">
          <span aria-hidden className="relative h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="absolute inset-y-0 inset-s-0 rounded-full bg-primary" style={{ width: `${p.visitsTotal ? Math.round((p.visitsDone / p.visitsTotal) * 100) : 0}%` }} /></span>
          <span className="text-sm font-semibold tabular-nums ltr-nums">{p.visitsDone}/{p.visitsTotal}</span>
        </div>
        <p className="text-sm text-muted-foreground">{t("nurse.carePlans.starts", { date: fmtDate(p.startDate) })} · {t("nurse.carePlans.remaining", { count: p.visitsRemaining, total: p.visitsTotal })}</p>
        {p.planKind === "MONTHLY" && p.status === "ACTIVE" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 p-2 text-sm">
            <span className="flex items-center gap-1.5"><Repeat className="size-4" aria-hidden />{p.autoRenew ? t("visitPlans.renewsOn", { date: fmtDate(p.periodEnd ?? null) }) : t("visitPlans.endsOn", { date: fmtDate(p.periodEnd ?? null) })}</span>
            {p.autoRenew ? <Button size="sm" variant="outline" className="min-h-10" disabled={stop.isPending} onClick={() => stop.mutate()}>{t("visitPlans.stopRenewal")}</Button> : null}
          </div>
        ) : null}
        {p.renewalNote ? <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm" role="status">{t("visitPlans.renewalShort")}</p> : null}
      </CardContent>
    </Card>
  );
}
