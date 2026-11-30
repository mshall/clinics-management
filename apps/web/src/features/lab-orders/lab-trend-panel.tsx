import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { useAnalytes, useTrend, type TrendSeries } from "./lab-orders-api";

function Spark({ s }: { s: TrendSeries }) {
  const w = 320, h = 90, pad = 8;
  const vals = s.points.map((p) => p.valueNum);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (i: number) => (s.points.length === 1 ? w / 2 : pad + (i * (w - 2 * pad)) / (s.points.length - 1));
  const y = (v: number) => h - pad - ((v - lo) * (h - 2 * pad)) / span;
  const d = s.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.valueNum).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full max-w-sm text-primary" role="img" aria-label={s.analyteName}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" />
      {s.points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.valueNum)} r="3" fill="currentColor" />)}
    </svg>
  );
}

/** L-P1-1: per-analyte history. Series are split by unit and method; the server never merges unlike values and the UI says so. */
export function LabTrendPanel({ patientId }: { patientId: string }) {
  const { t } = useTranslation();
  const analytes = useAnalytes(patientId);
  const [chosen, setKey] = useState("");
  const key = chosen || analytes.data?.[0]?.analyteKey || "";
  const trend = useTrend(patientId, key || undefined);
  const series = useMemo(() => trend.data?.series ?? [], [trend.data]);
  return (
    <Card data-testid="lab-trend-panel">
      <CardHeader><CardTitle className="text-base">{t("labOrders.trend.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!analytes.data?.length ? <p className="text-sm text-muted-foreground">{t("labOrders.trend.none")}</p> : (
          <>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("labOrders.trend.choose")}</span>
              <select className={nativeSelectClassName} value={key} onChange={(e) => setKey(e.target.value)} data-testid="lab-trend-analyte">
                {analytes.data.map((a) => <option key={a.analyteKey} value={a.analyteKey}>{a.analyteName} ({a.count})</option>)}
              </select>
            </label>
            {trend.data?.notComparable ? <p role="note" className="rounded-md border border-border bg-muted p-2 text-sm" data-testid="lab-trend-mixed">{t("labOrders.trend.mixed")}</p> : null}
            <div className="space-y-4">
              {series.map((s) => (
                <div key={s.key} className="space-y-1" data-testid="lab-trend-series">
                  <p className="text-sm font-medium">
                    {s.analyteName} · {t("labOrders.trend.unit")}: <span dir="ltr">{s.unit ?? "-"}</span> · {t("labOrders.trend.method")}: {s.method === "unspecified" ? t("labOrders.trend.unspecified") : s.method}
                    <span className="text-muted-foreground"> · {t("labOrders.trend.points", { n: s.points.length })}</span>
                  </p>
                  <Spark s={s} />
                  <ul className="text-xs text-muted-foreground" dir="ltr">
                    {s.points.map((p, i) => <li key={i}>{(p.collectedAt ?? p.releasedAt ?? "").slice(0, 10)}: {p.valueNum} {s.unit ?? ""} {p.flag && p.flag !== "NORMAL" ? `(${p.flag})` : ""}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
