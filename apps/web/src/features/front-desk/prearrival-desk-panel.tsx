import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { apiGet } from "@/lib/http";

type Item = {
  appointmentId: string;
  startsAt: string;
  patientName: string;
  patientNameAr: string;
  ready: boolean;
  steps: { details: boolean; consent: boolean; formsRequired: boolean; formsDone: boolean; onMyWay: boolean };
};

/** CM11: shown on the front desk only when clinic.prearrival_checkin is ON for this organisation. */
export function PrearrivalDeskPanel({ clinicId }: { clinicId: string }) {
  const { t, i18n } = useTranslation();
  const flags = useEffectiveFlags();
  const on = flags.data?.flags.find((f) => f.key === "clinic.prearrival_checkin")?.effective === true;
  const date = new Date().toLocaleDateString("en-CA");
  const q = useQuery({
    queryKey: ["prearrival", clinicId, date],
    queryFn: () => apiGet<{ items: Item[] }>(`/api/v1/scheduling/prearrival?clinicId=${encodeURIComponent(clinicId)}&date=${date}`),
    enabled: Boolean(clinicId) && on,
    refetchInterval: 20_000,
  });
  if (!on) return null;
  const ar = i18n.language.startsWith("ar");
  return (
    <Card data-testid="prearrival-desk">
      <CardHeader>
        <CardTitle className="text-base">{t("prearrival.deskTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {(q.data?.items ?? []).map((item) => (
          <div key={item.appointmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <span className="font-medium">{ar ? item.patientNameAr : item.patientName}</span>
            <span className="text-muted-foreground ltr-nums">{new Date(item.startsAt).toLocaleTimeString(ar ? "ar" : "en", { timeStyle: "short" })}</span>
            <span>{item.ready ? t("prearrival.ready") : t("prearrival.notReady")}</span>
            {item.steps.onMyWay ? <span>{t("prearrival.onMyWayDone")}</span> : null}
            {item.steps.formsRequired && !item.steps.formsDone ? <span>{t("prearrival.formsDue")}</span> : null}
          </div>
        ))}
        {!q.isPending && !(q.data?.items.length) ? <p className="text-muted-foreground">{t("prearrival.none")}</p> : null}
      </CardContent>
    </Card>
  );
}
