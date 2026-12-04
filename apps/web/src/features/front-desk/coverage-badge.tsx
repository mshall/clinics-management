import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { StatusPill } from "@/features/nurse/nurse-shared";
import { useErrorText } from "@/features/nurse/nurse-shared-utils";
import { apiGet, apiPost } from "@/lib/http";

/** CM06 (clinic.insurance_v2): the patient's primary insurance card and eligibility at booking and check-in. Shown only when the flag is ON. */
type Coverage = {
  on: string;
  state: "NO_INSURANCE" | "CARD_NOT_VALID" | "NEEDS_CHECK" | "ELIGIBLE" | "PARTIAL" | "NOT_ELIGIBLE";
  membership: { payerNameEn: string; payerNameAr: string; memberNumber: string; planRef: string | null } | null;
  eligibility: { status: string; coveragePercent: number | null; mode: string; checkedAt: string; usable: boolean } | null;
};
const TONE = { NO_INSURANCE: "muted", CARD_NOT_VALID: "bad", NEEDS_CHECK: "warn", ELIGIBLE: "ok", PARTIAL: "warn", NOT_ELIGIBLE: "bad" } as const;

export function CoverageBadge({ patientId, on }: { patientId: string; on?: string }) {
  const flags = useEffectiveFlags();
  const enabled = flags.data?.flags.find((f) => f.key === "clinic.insurance_v2")?.effective === true;
  return enabled ? <CoverageInner patientId={patientId} on={on} /> : null;
}

function CoverageInner({ patientId, on }: { patientId: string; on?: string }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const errText = useErrorText();
  const qc = useQueryClient();
  const key = ["coverage", patientId, on ?? ""];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet<Coverage>(`/api/v1/clinic/insurance-v2/patients/${patientId}/coverage${on ? `?on=${encodeURIComponent(on)}` : ""}`) });
  const record = useMutation({
    mutationFn: (status: "ELIGIBLE" | "NOT_ELIGIBLE") => apiPost<Coverage>(`/api/v1/clinic/insurance-v2/patients/${patientId}/coverage/check`, { mode: "MANUAL", manual: { status } }),
    onSuccess: (c) => { qc.setQueryData(key, c); toast.success(t("coverage.recorded")); },
    onError: (e) => toast.error(errText(e)),
  });
  if (!q.data || q.data.state === "NO_INSURANCE") return null;
  const c = q.data;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm sm:col-span-2" data-testid="coverage-badge" aria-live="polite">
      <StatusPill tone={TONE[c.state]}>{t(`coverage.state.${c.state}`)}{c.state === "PARTIAL" && c.eligibility?.coveragePercent != null ? ` ${c.eligibility.coveragePercent}%` : ""}</StatusPill>
      {c.membership ? (
        <span>
          {ar ? c.membership.payerNameAr || c.membership.payerNameEn : c.membership.payerNameEn}
          {" · "}<span dir="ltr" className="ltr-nums">{c.membership.memberNumber}</span>
          {c.membership.planRef ? ` · ${c.membership.planRef}` : ""}
        </span>
      ) : null}
      {c.state === "NEEDS_CHECK" || c.state === "NOT_ELIGIBLE" ? (
        <span className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={record.isPending} onClick={() => record.mutate("ELIGIBLE")}>{t("coverage.payerSaysEligible")}</Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-11" disabled={record.isPending} onClick={() => record.mutate("NOT_ELIGIBLE")}>{t("coverage.payerSaysNot")}</Button>
        </span>
      ) : null}
    </div>
  );
}
