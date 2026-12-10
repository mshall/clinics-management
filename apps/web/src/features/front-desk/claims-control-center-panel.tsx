import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiErrorMessage } from "@/lib/api-error-message";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { apiGet, apiPost } from "@/lib/http";
import { localeForLanguage } from "@/lib/locale-display";
import { formatMoneyAmount } from "@/lib/money-display";

type Receipt = { id: string; externalRef: string; amountMinor: number; currency: string; reason: string | null };
type Proposal = { id: string; receiptId: string; kind: "SETTLE" | "REVERSE"; amountMinor: number; currency: string; note: string | null; version: number };
type Partial = { claimLineId: string; externalRef: string; currency: string; outstanding: number; bucket: string };
type Overdue = { claimLineId: string; externalRef: string; currency: string; outstanding: number; ageDays: number };
type Queues = { totals: { denials: number; preauthorisations: number; overdue: number }; overdue: Overdue[]; overdueAfterDays: number; suggested: Receipt[]; needsReview: Receipt[]; conflicts: Receipt[]; awaitingApproval: Proposal[]; partiallyPaid: Partial[]; ledgerDrift: unknown[] };

/** V4.2 — Insurance Control Center: remittance receipts a person has to decide. The server enforces every rule. */
export function ClaimsControlCenterPanel({ lines }: { lines: { id: string; externalRef: string }[] }) {
  const { t, i18n } = useTranslation();
  const locale = localeForLanguage(i18n.language);
  const qc = useQueryClient();
  const [pick, setPick] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const queues = useQuery({ queryKey: ["claims", "queues"], queryFn: () => apiGet<Queues>("/api/v1/claims/control-center/queues"), retry: false });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) => apiPost(`/api/v1/claims/remittances/receipts/${path}`, body),
    onSuccess: () => {
      toast.success(t("claims.queueDone"));
      void qc.invalidateQueries({ queryKey: ["claims"] });
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const money = (minor: number, currency: string) => formatMoneyAmount(minor / 100, currency, locale);

  if (!queues.data) return null;
  const q = queues.data;
  const review = [...q.suggested, ...q.needsReview];

  return (
    <Card data-testid="claims-control-center">
      <CardHeader>
        <CardTitle>{t("claims.controlCenter")}</CardTitle>
        <CardDescription>
          {t("claims.queueCounts", { review: review.length, approval: q.awaitingApproval.length, conflicts: q.conflicts.length, partial: q.partiallyPaid.length })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>{t("claims.queueWaiting", { denials: q.totals.denials, preauth: q.totals.preauthorisations, overdue: q.totals.overdue, days: q.overdueAfterDays })}</p>
        {q.overdue.map((l) => (
          <p key={`o-${l.claimLineId}`}>{t("claims.queueOverdue", { ref: l.externalRef, amount: formatMoneyAmount(l.outstanding, l.currency, locale), age: l.ageDays })}</p>
        ))}
        {q.ledgerDrift.length > 0 && <p className="font-medium text-destructive">{t("claims.queueDrift", { count: q.ledgerDrift.length })}</p>}

        {q.awaitingApproval.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{t(p.kind === "REVERSE" ? "claims.queueReversal" : "claims.queueSettlement")}</span>
            <span>{money(p.amountMinor, p.currency)}</span>
            <span className="text-muted-foreground">{p.note}</span>
            <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ path: `${p.receiptId}/approve`, body: { proposalId: p.id } })}>
              {t("claims.queueApprove")}
            </Button>
          </div>
        ))}

        {review.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2">
            <span className="font-medium" dir="ltr">{r.externalRef}</span>
            <span>{money(r.amountMinor, r.currency)}</span>
            <select
              className={`${nativeSelectClassName} w-48`}
              aria-label={t("claims.queuePickLine")}
              value={pick[r.id] ?? ""}
              onChange={(e) => setPick((s) => ({ ...s, [r.id]: e.target.value }))}
            >
              <option value="">{t("claims.queuePickLine")}</option>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>{l.externalRef}</option>
              ))}
            </select>
            <Input className="w-56" aria-label={t("claims.queueNote")} placeholder={t("claims.queueNote")} value={note[r.id] ?? ""} onChange={(e) => setNote((s) => ({ ...s, [r.id]: e.target.value }))} />
            <Button
              size="sm"
              disabled={act.isPending || !pick[r.id]}
              onClick={() => act.mutate({ path: `${r.id}/propose`, body: { claimLineId: pick[r.id], note: note[r.id], overrideRefMismatch: Boolean(note[r.id]?.trim()) } })}
            >
              {t("claims.queuePropose")}
            </Button>
            <Button size="sm" variant="outline" disabled={act.isPending || !note[r.id]?.trim()} onClick={() => act.mutate({ path: `${r.id}/revoke`, body: { reason: note[r.id] } })}>
              {t("claims.queueRevoke")}
            </Button>
          </div>
        ))}

        {q.conflicts.map((c) => (
          <p key={`c-${c.id}`}>{t("claims.queueConflict", { ref: c.externalRef, amount: money(c.amountMinor, c.currency) })}</p>
        ))}
        {q.partiallyPaid.map((l) => (
          <p key={l.claimLineId}>{t("claims.queuePartial", { ref: l.externalRef, amount: formatMoneyAmount(l.outstanding, l.currency, locale), bucket: l.bucket === "NEEDS_REVIEW" ? t("claims.queueNoDate") : l.bucket })}</p>
        ))}
      </CardContent>
    </Card>
  );
}
