import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MatchCandidate } from "../identity/identity-api";
import "../identity/identity-i18n";

/** Masked candidate rows (names are for staff; identifiers are always masked by the API). The action is staff's explicit choice. */
export function IdentityMatchCandidatesList({ candidates, empty, actionLabel, busy, onPick }: { candidates: MatchCandidate[]; empty: string; actionLabel: string; busy?: boolean; onPick: (c: MatchCandidate) => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  if (candidates.length === 0) return <p className="text-sm text-muted-foreground" data-testid="passport-no-candidates">{empty}</p>;
  return (
    <ul className="space-y-2" data-testid="passport-candidates">
      {candidates.map((c) => (
        <li key={c.patientId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-sm" data-testid="passport-candidate" data-outcome={c.outcome}>
          <div className="space-y-0.5">
            <p className="font-medium">{ar && c.fullNameAr ? c.fullNameAr : c.fullNameEn}</p>
            <p className="text-xs text-muted-foreground ltr-nums">{t("pid.match.mrn")} {c.mrn}{c.birthYear ? ` · ${t("pid.match.birthYear", { year: c.birthYear })}` : ""}{c.phoneMasked ? ` · ${c.phoneMasked}` : ""}{c.nationalIdMasked ? ` · ${c.nationalIdMasked}` : ""}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={c.outcome === "VERIFIED_EXISTING" ? "default" : "secondary"}>{t(`pid.match.outcome.${c.outcome}`)}</Badge>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onPick(c)} data-testid="passport-link">{actionLabel}</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
