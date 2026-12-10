import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet } from "@/lib/http";
import { localeForLanguage } from "@/lib/locale-display";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageShell, StatusPill } from "./nurse-shared";
import { OperationsMetrics } from "./operations-metrics";

type OperationsDay = {
  date: string;
  timeZone: string;
  truncated: boolean;
  visits: { id: string; clinicianId: string | null; state: string; plannedStartsAt: string; plannedEndsAt: string }[];
  unassigned: string[];
  late: string[];
  missed: string[];
  unsignedRecords: string[];
  conflicts: { visitId: string; shiftId: string }[];
  shifts: { id: string }[];
  openIncidents: { total: number };
  openSafetyAlerts: { total: number };
  credentialsExpiring: { userId: string; reverifyBy: string }[];
};

/** V4.3 §65 — the dispatcher's day: what needs attention first, then every visit. Times are shown in the organisation's zone. */
export function OperationsPage() {
  const { t, i18n } = useTranslation();
  const [date, setDate] = useState("");
  const q = useQuery({ queryKey: ["nurse", "operations", date], queryFn: () => apiGet<OperationsDay>(`/api/v1/nurse/operations/day${date ? `?date=${date}` : ""}`), refetchInterval: 30_000, retry: false });
  const d = q.data;
  const time = (iso: string) => new Date(iso).toLocaleTimeString(localeForLanguage(i18n.language), { timeStyle: "short", timeZone: d?.timeZone });
  const counts: [string, number][] = d
    ? [
        [t("nurse.operations.safetyAlerts"), d.openSafetyAlerts.total],
        [t("nurse.operations.late"), d.late.length],
        [t("nurse.operations.unassigned"), d.unassigned.length],
        [t("nurse.operations.conflicts"), d.conflicts.length],
        [t("nurse.operations.missed"), d.missed.length],
        [t("nurse.operations.unsigned"), d.unsignedRecords.length],
        [t("nurse.operations.incidents"), d.openIncidents.total],
        [t("nurse.operations.credentials"), d.credentialsExpiring.length],
        [t("nurse.operations.shifts"), d.shifts.length],
      ]
    : [];
  const flags = (id: string) =>
    d ? ([["late", d.late], ["unassigned", d.unassigned], ["missed", d.missed], ["unsigned", d.unsignedRecords]] as const).filter(([, ids]) => ids.includes(id)).map(([k]) => k) : [];

  return (
    <PageShell title={t("nurse.operations.title")} subtitle={d ? t("nurse.operations.subtitle", { date: d.date, zone: d.timeZone }) : undefined} testId="nurse-operations">
      <Input type="date" className="w-44" aria-label={t("nurse.operations.date")} value={date} onChange={(e) => setDate(e.target.value)} />
      {q.isLoading && <LoadingBlock />}
      {q.isError && <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />}
      {d && (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {counts.map(([label, n]) => (
              <Card key={label}>
                <CardContent className="p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="text-2xl font-semibold">{n}</dd>
                </CardContent>
              </Card>
            ))}
          </dl>
          <OperationsMetrics />
          {d.truncated && <p className="text-sm text-destructive">{t("nurse.operations.truncated", { count: d.visits.length })}</p>}
          {d.visits.length === 0 ? (
            <EmptyBlock message={t("nurse.operations.noVisits")} />
          ) : (
            <ul className="space-y-2">
              {d.visits.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">
                  <span className="font-medium">{time(v.plannedStartsAt)} – {time(v.plannedEndsAt)}</span>
                  <StatusPill tone="muted">{t(`nurse.operations.state.${v.state}`)}</StatusPill>
                  {flags(v.id).map((f) => (
                    <StatusPill key={f} tone={f === "unsigned" ? "warn" : "bad"}>{t(`nurse.operations.${f}`)}</StatusPill>
                  ))}
                  {d.conflicts.some((c) => c.visitId === v.id) && <StatusPill tone="bad">{t("nurse.operations.conflicts")}</StatusPill>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </PageShell>
  );
}
