import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchPatientsList } from "@/lib/api-hooks";
import type { PatientDto } from "@/lib/api-schema";
import { apiErrorMessage } from "@/features/platform/platform-shared";
import { linkEmergency, listEmergency, type EmergencyRow } from "./onboarding-api";
import "./onboarding-i18n";

/** Emergency charts waiting for a real identity. Linking merges the emergency chart INTO the full record staff pick: only on their explicit press, never automatic. */
export function EmergencyReconciliationPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const ar = i18n.language.startsWith("ar");
  const q = useQuery({ queryKey: ["patients", "emergency", "list"], queryFn: listEmergency });
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const found = useQuery({
    queryKey: ["patients", "emergency", "search", search],
    queryFn: () => fetchPatientsList({ page: 1, pageSize: 8, sortBy: "createdAt", sortOrder: "desc", search }),
    enabled: Boolean(open) && search.trim().length >= 2,
  });
  const link = useMutation({
    mutationFn: (v: { id: string; patientId: string }) => linkEmergency(v.id, v.patientId),
    onSuccess: () => { toast.success(t("ob.emergency.linked")); setOpen(null); setSearch(""); void qc.invalidateQueries({ queryKey: ["patients"] }); },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const rows: EmergencyRow[] = q.data?.items ?? [];
  const pname = (p: PatientDto) => (ar && p.firstNameAr ? `${p.firstNameAr} ${p.lastNameAr ?? ""}` : `${p.firstNameEn} ${p.lastNameEn}`).trim();
  return (
    <div className="space-y-4" data-testid="emergency-reconciliation-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("ob.emergency.reconcile")}</h1>
        <p className="text-muted-foreground">{t("ob.emergency.reconcileHint")}</p>
        <Link to="/patients" className="text-sm underline">{t("ob.emergency.back")}</Link>
      </div>
      {rows.length === 0 && !q.isPending ? <p className="text-sm text-muted-foreground" data-testid="emergency-none">{t("ob.emergency.none")}</p> : null}
      {rows.map((r) => (
        <Card key={r.id} data-testid="emergency-row">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <CardTitle className="text-base ltr-nums">{r.mrn}</CardTitle>
            <span className="text-sm text-muted-foreground">
              {r.gender === "M" ? t("ob.emergency.male") : r.gender === "F" ? t("ob.emergency.female") : t("ob.emergency.unknown")}
              {r.approxAgeYears !== null ? ` · ${t("ob.emergency.ageValue", { years: r.approxAgeYears })}` : ""} · {t("ob.emergency.visits", { n: r.encounters })} · {t("ob.emergency.created_at")} {new Date(r.createdAt).toLocaleString(ar ? "ar-EG" : "en-GB")}
            </span>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm"><Link to={`/patients/${r.id}`}>{t("ob.emergency.openChart")}</Link></Button>
              <Button type="button" size="sm" onClick={() => { setOpen(open === r.id ? null : r.id); setSearch(""); }} data-testid="emergency-link-open">{t("ob.emergency.link")}</Button>
            </div>
            {open === r.id ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("ob.emergency.linkSearch")} aria-label={t("ob.emergency.linkPrompt")} data-testid="emergency-link-search" />
                <ul className="space-y-1">
                  {(found.data?.items ?? []).filter((p) => p.id !== r.id).map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{pname(p)} · <span className="ltr-nums">{p.mrn}</span></span>
                      <Button type="button" size="sm" variant="outline" disabled={link.isPending} onClick={() => link.mutate({ id: r.id, patientId: p.id })} data-testid="emergency-link-confirm">{t("ob.emergency.linkConfirm")}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
