import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { apiGet } from "@/lib/http";
import { ErrorBlock, LoadingBlock } from "./nurse-shared";
import { money, todayIso } from "./nurse-shared-utils";

type Metrics = {
  from: string;
  to: string;
  currency: string | null;
  visits: { finished: number; missed: number; cancelled: number };
  continuity: { sameNursePercent: number | null };
  money: { visitRevenueMinor: number | null; visitPayMinor: number | null; shiftPayMinor: number | null; visitContributionMinor: number | null };
};

/** V4.3 §68 — the last 30 days. A figure whose inputs are not recorded says so instead of showing zero. */
export function OperationsMetrics() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["nurse", "operations", "metrics"], queryFn: () => apiGet<Metrics>(`/api/v1/nurse/operations/metrics?from=${todayIso(-29)}&to=${todayIso()}`), retry: false });
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  const m = q.data!;
  const unknown = t("nurse.operations.metrics.notRecorded");
  const amount = (v: number | null) => (v === null ? unknown : `${money(v / 100)} ${m.currency}`);
  const rows: [string, string | number][] = [
    [t("nurse.operations.metrics.finished"), m.visits.finished],
    [t("nurse.operations.metrics.missed"), m.visits.missed],
    [t("nurse.operations.metrics.cancelled"), m.visits.cancelled],
    [t("nurse.operations.metrics.continuity"), m.continuity.sameNursePercent === null ? unknown : `${m.continuity.sameNursePercent}%`],
    [t("nurse.operations.metrics.revenue"), amount(m.money.visitRevenueMinor)],
    [t("nurse.operations.metrics.visitPay"), amount(m.money.visitPayMinor)],
    [t("nurse.operations.metrics.shiftPay"), amount(m.money.shiftPayMinor)],
    [t("nurse.operations.metrics.contribution"), amount(m.money.visitContributionMinor)],
  ];
  return (
    <section className="space-y-2" aria-labelledby="nurse-metrics-title">
      <h2 id="nurse-metrics-title" className="text-base font-semibold">{t("nurse.operations.metrics.title")}</h2>
      <Card>
        <CardContent className="p-3">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">{t("nurse.operations.metrics.note")}</p>
        </CardContent>
      </Card>
    </section>
  );
}
