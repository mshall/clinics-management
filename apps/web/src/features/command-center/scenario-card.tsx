import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardLabel, CardList, ListRow } from "@/brand/cards/Cards";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiPost } from "@/lib/http";

type Outcome = { servedUnits: number; revenueMinor: number; costMinor: number; marginMinor: number };
type Reply = {
  inputs: { currency: string; priceMinor: number | null; demandUnits: number | null; noShowBps: number | null };
  result: { status: "OK" | "UNSUPPORTED"; missing: string[]; baseline: Outcome | null; scenario: Outcome | null; deltaMarginMinor: number | null };
};

const CHANGES = ["NO_SHOW", "PRICE", "SUPPLIER_COST"] as const;
const FIELDS = ["capacityUnits", "variableCost", "fixedCost"] as const;

/** V4.3 §41 — a one-month estimate. Price, demand and no-shows come from the records; capacity and costs are typed in, never assumed. */
export function ScenarioCard({ money }: { money: (minor: number, currency: string) => string }) {
  const { t } = useTranslation();
  const [type, setType] = useState<(typeof CHANGES)[number]>("NO_SHOW");
  const [value, setValue] = useState("");
  const [given, setGiven] = useState<Record<string, string>>({});
  const run = useMutation({ mutationFn: (body: unknown) => apiPost<Reply>("/api/v1/fi/simulate", body) });
  const number = (s: string | undefined) => (s?.trim() && Number.isFinite(Number(s)) ? Number(s) : undefined);
  const target = number(value);

  const submit = () => {
    if (target === undefined) return;
    const hundredths = Math.round(target * 100);
    const change = type === "NO_SHOW" ? { type, noShowBps: hundredths } : type === "PRICE" ? { type, priceMinor: hundredths } : { type, variableCostDeltaBps: hundredths };
    const variable = number(given.variableCost);
    const fixed = number(given.fixedCost);
    run.mutate({ change, assumptions: { capacityUnits: number(given.capacityUnits), variableCostPerUnitMinor: variable === undefined ? undefined : Math.round(variable * 100), fixedCostMinor: fixed === undefined ? undefined : Math.round(fixed * 100) } });
  };
  const r = run.data?.result;
  const currency = run.data?.inputs.currency ?? "";

  return (
    <Card wide>
      <CardLabel>{t("commandCenter.scenario.title")}</CardLabel>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="flex flex-wrap gap-2">
          {CHANGES.map((c) => (
            <Button key={c} type="button" size="sm" variant={c === type ? "default" : "outline"} aria-pressed={c === type} onClick={() => { setType(c); run.reset(); }}>{t(`commandCenter.scenario.change.${c}`)}</Button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="text-sm">{t(`commandCenter.scenario.value.${type}`)}<Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>
          {FIELDS.map((f) => (
            <label key={f} className="text-sm">{t(`commandCenter.scenario.${f}`)}<Input inputMode="decimal" value={given[f] ?? ""} onChange={(e) => setGiven((p) => ({ ...p, [f]: e.target.value }))} /></label>
          ))}
        </div>
        <Button type="submit" size="sm" className="self-start" disabled={target === undefined || run.isPending}>{t("commandCenter.scenario.run")}</Button>
      </form>
      <div role="status">
        {run.isError ? <p className="kc-sub">{t("commandCenter.errors.generic")}</p> : null}
        {r?.status === "UNSUPPORTED" ? <p className="kc-sub">{t("commandCenter.scenario.missing", { list: r.missing.map((m) => t(`commandCenter.scenario.input.${m}`, { defaultValue: m })).join("، ") })}</p> : null}
        {r?.status === "OK" && r.baseline && r.scenario ? (
          <CardList>
            <ListRow title={t("commandCenter.scenario.now")} end={money(r.baseline.marginMinor, currency)} />
            <ListRow title={t("commandCenter.scenario.after")} end={money(r.scenario.marginMinor, currency)} />
            <ListRow title={t("commandCenter.scenario.difference")} end={money(r.deltaMarginMinor ?? 0, currency)} />
          </CardList>
        ) : null}
      </div>
      <p className="kc-sub">{t("commandCenter.scenario.note")}</p>
    </Card>
  );
}
