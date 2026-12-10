import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet, ApiError } from "@/lib/http";
import { useAuthStore } from "@/stores/auth-store";
import { useCommandCenterActions, type ActionItem } from "./command-center-api";

const NEEDS_TEXT = { ANALYZED: "recommendation", EXECUTED: "observed" } as const;

/** One finding and its single next step. The server enforces the order, the second approver and version checks. */
export function ActionRow({ item, money }: { item: ActionItem; money: (minor: number, currency: string) => string }) {
  const { t } = useTranslation();
  const me = useAuthStore((s) => s.user?.id);
  const { run } = useCommandCenterActions();
  const [text, setText] = useState("");
  const check = useMutation({ mutationFn: () => apiGet<{ outcome: "STILL_DETECTED" | "NOT_DETECTED" | "NOT_CHECKED" }>(`/api/v1/fi/actions/${item.id}/verification`) });
  const needs = NEEDS_TEXT[item.status as keyof typeof NEEDS_TEXT];

  const next = (): Record<string, unknown> | null => {
    switch (item.status) {
      case "DETECTED": return { type: "investigate" };
      case "INVESTIGATING": return { type: "analyze", facts: item.facts, causes: item.possibleCauses };
      case "ANALYZED": return text.trim() ? { type: "recommend", recommendation: text.trim() } : null;
      case "RECOMMENDED": return { type: "approve" };
      case "APPROVED": return me ? { type: "assign", assigneeId: me } : null;
      case "ASSIGNED": return { type: "start" };
      case "EXECUTING": return { type: "complete", evidence: item.evidence };
      case "EXECUTED": {
        const observed = Number(text);
        if (!text.trim() || !Number.isFinite(observed) || observed < 0 || !item.currency) return null;
        return { type: "measure", measurement: { method: "Observed amount after the change", direction: "DECREASE", baselineMinor: item.estimatedImpactMinor ?? 0, observedMinor: Math.round(observed * 100), currency: item.currency, sources: item.evidence } };
      }
      case "MEASURED": return { type: "verify" };
      default: return null;
    }
  };
  const command = next();
  const send = (c: Record<string, unknown>) =>
    run.mutate(
      { id: item.id, expectedVersion: item.version, command: c },
      {
        onSuccess: () => setText(""),
        onError: (e) => {
          const code = e instanceof ApiError ? (e.body as { code?: string } | undefined)?.code : undefined;
          toast.error(t(`commandCenter.errors.${code ?? "generic"}`, { defaultValue: t("commandCenter.errors.generic") }));
        },
      },
    );
  const open = !["VERIFIED", "DISMISSED", "COMPENSATED"].includes(item.status);

  return (
    <div className="flex flex-col gap-2" data-testid={`cc-action-item-${item.ruleId}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{t(`commandCenter.rules.${item.ruleId}`, { defaultValue: item.ruleId })}</span>
        <span className="kc-chip">{t(`commandCenter.status.${item.status}`)}</span>
        {item.estimatedImpactMinor !== null && item.currency ? <span className="text-muted-foreground">{t("commandCenter.estimated", { amount: money(item.estimatedImpactMinor, item.currency) })}</span> : null}
        {item.realisedMinor !== null && item.currency ? <span>{t("commandCenter.realised", { amount: money(item.realisedMinor, item.currency) })}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button size="sm" variant="ghost" disabled={check.isPending} onClick={() => check.mutate()}>{t("commandCenter.recheck")}</Button>
        <span role="status">{check.data ? t(`commandCenter.outcome.${check.data.outcome}`) : check.isError ? t("commandCenter.errors.generic") : null}</span>
      </div>
      {item.recommendation ? <p className="text-sm text-muted-foreground">{item.recommendation}</p> : null}
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          {needs ? <Input className="max-w-xs" value={text} inputMode={needs === "observed" ? "decimal" : "text"} aria-label={t(`commandCenter.${needs}`)} placeholder={t(`commandCenter.${needs}`)} onChange={(e) => setText(e.target.value)} /> : null}
          <Button size="sm" disabled={!command || run.isPending} onClick={() => command && send(command)}>{t(`commandCenter.next.${item.status}`)}</Button>
          {["DETECTED", "INVESTIGATING", "ANALYZED", "RECOMMENDED"].includes(item.status) ? (
            <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => send({ type: "dismiss", reason: t("commandCenter.dismissReason") })}>{t("commandCenter.dismiss")}</Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
