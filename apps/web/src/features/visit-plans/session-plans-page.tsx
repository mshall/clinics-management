import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/http";
import { useSchedulingPhysiciansQuery } from "@/lib/api-hooks";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageShell } from "@/features/nurse/nurse-shared";
import { useClinics } from "@/features/nurse/nurse-shared-utils";
import { PlanCard, type PlanRow } from "./plan-card";
import { VisitPlanDialog } from "./visit-plan-dialog";


/** Session plans for clinics (physiotherapy): courses of sessions at the clinic or at home, booked from the therapist's calendar. */
export function SessionPlansPage() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const clinics = useClinics();
  const clinicId = clinics.data?.[0]?.id ?? "";
  const therapists = useSchedulingPhysiciansQuery({ clinicId: clinicId || undefined, enabled: Boolean(clinicId) });
  const plans = useQuery({ queryKey: ["visit-plans", "list"], queryFn: () => apiGet<{ items: PlanRow[] }>("/api/v1/nurse/care-plans") });
  return (
    <PageShell
      title={t("visitPlans.sessionPlansTitle")}
      subtitle={t("visitPlans.sessionPlansSubtitle")}
      testId="session-plans"
      actions={<Button className="min-h-11" disabled={!clinicId} onClick={() => setOpen(true)} data-testid="session-plan-new"><Plus className="size-4" aria-hidden /> {t("visitPlans.new")}</Button>}
    >
      {plans.isLoading ? <LoadingBlock /> : null}
      {plans.isError ? <ErrorBlock error={plans.error} onRetry={() => void plans.refetch()} /> : null}
      {plans.data && plans.data.items.length === 0 ? <EmptyBlock message={t("visitPlans.empty")} /> : null}
      <ul className="grid gap-3 md:grid-cols-2">{plans.data?.items.map((p) => <li key={p.id}><PlanCard plan={p} /></li>)}</ul>
      {open ? <VisitPlanDialog clinicId={clinicId} clinicians={(therapists.data ?? []).map((d) => ({ id: d.userId, name: d.displayName }))} gateKey="clinic.session_plans" onClose={() => setOpen(false)} /> : null}
    </PageShell>
  );
}
