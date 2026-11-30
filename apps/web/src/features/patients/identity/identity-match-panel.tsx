import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { queryIsWorthSending } from "./identity-query";
import { postMatch, type MatchCandidate, type MatchOutcome, type MatchQuery } from "./identity-api";
import "./identity-i18n";

const tone: Record<MatchOutcome, "default" | "secondary" | "outline" | "muted"> = {
  VERIFIED_EXISTING: "default",
  POSSIBLE_MATCH: "secondary",
  CONFLICT: "outline",
  NO_MATCH: "muted",
  INSUFFICIENT_INFO: "muted",
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

export type IdentityMatchPanelProps = {
  query: MatchQuery;
  enabled: boolean;
  /** Called for "Use this patient". */
  onUse: (patient: MatchCandidate) => void;
  /** Called for "This is a different person". */
  onDifferent: (patient: MatchCandidate) => void;
  /** Patient ids the user already marked as different people. */
  dismissedIds: ReadonlySet<string>;
  /** Phone typed in the form (for the shared phone note). */
  sharedPhoneIds?: ReadonlySet<string>;
  /** The best outcome of the latest check (for the onboarding analytics feed; no patient data). */
  onOutcome?: (outcome: string | undefined) => void;
};

/** Live "possible existing patients" panel: outcome, explanation and MASKED identifiers only. A hint for the human, never an automatic merge. */
export function IdentityMatchPanel({ query, enabled, onUse, onDifferent, dismissedIds, sharedPhoneIds, onOutcome }: IdentityMatchPanelProps) {
  const { t, i18n } = useTranslation();
  const debouncedKey = useDebounced(JSON.stringify(query), 600);
  const debounced = useMemo(() => JSON.parse(debouncedKey) as MatchQuery, [debouncedKey]);
  const worth = enabled && queryIsWorthSending(debounced);
  const q = useQuery({ queryKey: ["patient-identity", "match", debounced], queryFn: () => postMatch(debounced), enabled: worth, retry: false, staleTime: 15_000 });
  const ar = i18n.language.startsWith("ar");
  const outcome = q.data?.outcome;
  useEffect(() => { onOutcome?.(outcome); }, [outcome, onOutcome]);

  if (!enabled) return null;
  const candidates = (q.data?.candidates ?? []).filter((c) => !dismissedIds.has(c.patientId));

  return (
    <section className="space-y-2 rounded-xl border border-border bg-muted/20 p-3.5 sm:p-4" data-testid="identity-match-panel" aria-live="polite">
      <div className="space-y-0.5">
        <h3 className="text-sm font-semibold text-foreground">{t("pid.match.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("pid.match.hint")} {t("pid.fmtOnly")}</p>
      </div>
      {!worth ? <p className="text-xs text-muted-foreground">{t("pid.match.insufficient")}</p> : null}
      {worth && q.isFetching ? <p className="text-xs text-muted-foreground">{t("pid.match.checking")}</p> : null}
      {worth && q.isError ? <p className="text-xs text-muted-foreground">{t("pid.match.error")}</p> : null}
      {worth && q.isSuccess && candidates.length === 0 ? <p className="text-xs text-muted-foreground" data-testid="identity-match-none">{t("pid.match.none")}</p> : null}
      <ul className="space-y-2">
        {candidates.map((c) => (
          <li key={c.patientId} className="space-y-2 rounded-lg border border-border bg-background p-3 text-sm" data-testid="identity-match-candidate" data-outcome={c.outcome}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{ar ? c.fullNameAr || c.fullNameEn : c.fullNameEn}</p>
                <p className="text-xs text-muted-foreground ltr-nums">
                  {t("pid.match.mrn")} {c.mrn}
                  {c.birthYear ? ` - ${t("pid.match.birthYear", { year: c.birthYear })}` : ""}
                  {c.phoneMasked ? ` - ${c.phoneMasked}` : ""}
                  {c.nationalIdMasked ? ` - ${c.nationalIdMasked}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={tone[c.outcome]}>{t(`pid.match.outcome.${c.outcome}`)}</Badge>
                <span className="text-xs text-muted-foreground ltr-nums">{t("pid.match.score", { value: c.score.toFixed(2) })}</span>
              </div>
            </div>
            <ul className="flex flex-wrap gap-1.5 text-xs">
              {c.reasons.map((r) => (
                <li key={r.attribute} className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
                  {t(`pid.match.reason.${r.attribute}`, r.attribute)}: {t(`pid.match.result.${r.result}`)}
                </li>
              ))}
            </ul>
            {sharedPhoneIds?.has(c.patientId) ? <p className="text-xs text-muted-foreground">{t("pid.match.sharedPhoneNote")}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" asChild onClick={() => onUse(c)}>
                <Link to={`/patients/${c.patientId}`}>{t("pid.match.use")}</Link>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => onDifferent(c)}>{t("pid.match.different")}</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
