import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardLabel, CardList, ListRow } from "@/brand/cards/Cards";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiPut } from "@/lib/http";
import type { CommandCenter } from "./command-center-api";

type Service = CommandCenter["services"]["items"][number];

function CostEditor({ service }: { service: Service }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [value, setValue] = useState(service.directCostMinor === null ? "" : String(service.directCostMinor / 100));
  const save = useMutation({
    mutationFn: (directCostMinor: number | null) => apiPut(`/api/v1/fi/services/${service.catalogItemId}/direct-cost`, { directCostMinor }),
    onSuccess: () => client.invalidateQueries(),
  });
  const parsed = value.trim() === "" ? null : Math.round(Number(value) * 100);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0);
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate(parsed);
      }}
    >
      <Input className="w-24" inputMode="decimal" aria-label={t("commandCenter.cost.label", { name: service.name })} placeholder={t("commandCenter.cost.placeholder")} value={value} onChange={(e) => setValue(e.target.value)} />
      <Button type="submit" size="sm" variant="outline" disabled={!valid || save.isPending}>{t("commandCenter.cost.save")}</Button>
      {save.isError ? <span role="alert" className="kc-sub">{t("commandCenter.errors.generic")}</span> : null}
    </form>
  );
}

/** V4.3 §30 — margin appears only where a direct cost was entered; otherwise it stays unknown. */
export function ServicesCard({ services, money }: { services: CommandCenter["services"]; money: (minor: number, currency: string) => string }) {
  const { t } = useTranslation();
  return (
    <Card wide>
      <CardLabel>{t("commandCenter.services")}</CardLabel>
      <CardList>
        {services.items.map((s) => (
          <ListRow
            key={s.catalogItemId ?? s.name}
            title={`${s.name} · ${money(s.revenueMinor, services.currency)}`}
            sub={`${t("commandCenter.times", { count: s.count })} · ${s.marginMinor === null ? t("commandCenter.cost.unknown") : t("commandCenter.cost.margin", { amount: money(s.marginMinor, services.currency) })}`}
            end={s.catalogItemId ? <CostEditor service={s} /> : undefined}
          />
        ))}
      </CardList>
      <p className="kc-sub">{t("commandCenter.cost.note")}</p>
    </Card>
  );
}
