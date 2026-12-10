import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardLabel, CardList, ListRow } from "@/brand/cards/Cards";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/http";

type Briefing = { delivery: "PREVIEW_NOT_SENT"; message: { dir: "rtl" | "ltr"; headline: string; lines: string[] } };

/** V4.3 §40 — what a daily or weekly briefing would say. It is a preview: nothing is sent. */
export function BriefingCard() {
  const { t, i18n } = useTranslation();
  const [period, setPeriod] = useState<"daily" | "weekly">("daily");
  const lang = i18n.language.startsWith("ar") ? "ar" : "en";
  const q = useQuery({ queryKey: ["command-center", "briefing", period, lang], queryFn: () => apiGet<Briefing>(`/api/v1/fi/briefing?period=${period}&locale=${lang}`), retry: false, staleTime: 60_000 });
  return (
    <Card wide>
      <CardLabel>{t("commandCenter.briefing")}</CardLabel>
      <div className="flex gap-2">
        {(["daily", "weekly"] as const).map((p) => (
          <Button key={p} size="sm" variant={p === period ? "default" : "outline"} aria-pressed={p === period} onClick={() => setPeriod(p)}>{t(`commandCenter.${p}`)}</Button>
        ))}
      </div>
      {q.isLoading ? <p className="kc-sub">{t("commandCenter.loading")}</p> : null}
      {q.isError ? <p className="kc-sub">{t("commandCenter.unavailable")}</p> : null}
      {q.data ? (
        <div dir={q.data.message.dir}>
          <p className="font-medium">{q.data.message.headline}</p>
          <CardList>{q.data.message.lines.map((line, i) => <ListRow key={i} title={line} />)}</CardList>
        </div>
      ) : null}
      <p className="kc-sub">{t("commandCenter.notSent")}</p>
    </Card>
  );
}
