import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchPatientsList } from "@/lib/api-hooks";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { ApiError } from "@/lib/http";
import { addRelationship, DELEGATION_SCOPES, getRelationships, revokeRelationship, UI_ROLES, type DelegationScope, type RelationshipRole } from "./onboarding-api";
import "./onboarding-i18n";

function problemsOf(e: unknown): string[] {
  if (!(e instanceof ApiError) || !e.body || typeof e.body !== "object") return [];
  const b = e.body as { code?: string; problems?: string[] };
  return b.problems ?? (b.code ? [b.code] : []);
}

/** Guardians, caregivers, emergency contacts and prescription collectors. Access is explicit, can expire and be revoked; a shared phone grants nothing. */
export function PatientRelationshipsCard({ patientId }: { patientId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [personId, setPersonId] = useState("");
  const [role, setRole] = useState<RelationshipRole>("LEGAL_GUARDIAN");
  const [scopes, setScopes] = useState<Set<DelegationScope>>(new Set(["BOOK_APPOINTMENTS"]));
  const [expires, setExpires] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({ queryKey: ["patient-relationships", patientId], queryFn: () => getRelationships(patientId) });
  const found = useQuery({ queryKey: ["patient-relationships", "search", search], queryFn: () => fetchPatientsList({ search, page: 1, pageSize: 5 }), enabled: adding && search.trim().length >= 3 });

  const save = useMutation({
    mutationFn: () => addRelationship(patientId, { relatedPatientId: personId, roles: [role], grants: [...scopes].map((scope) => ({ scope, ...(expires ? { expiresAt: new Date(`${expires}T23:59:59`).toISOString() } : {}) })) }),
    onSuccess: async () => { setErr(null); setAdding(false); setPersonId(""); toast.success(t("onb.rel.saved")); await qc.invalidateQueries({ queryKey: ["patient-relationships", patientId] }); },
    onError: (e) => { const p = problemsOf(e)[0]; setErr(p ? t(`onb.rel.errors.${p}`, { defaultValue: p }) : e instanceof Error ? e.message : ""); },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeRelationship(patientId, id),
    onSuccess: async () => { toast.success(t("onb.rel.revoked")); await qc.invalidateQueries({ queryKey: ["patient-relationships", patientId] }); },
  });

  const d = q.data;
  const ar = i18n.language.startsWith("ar");
  const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(ar ? "ar-EG" : "en-GB") : t("onb.rel.noExpiry"));
  return (
    <Card data-testid="patient-relationships-card">
      <CardHeader>
        <CardTitle className="text-base">{t("onb.rel.title")}</CardTitle>
        <CardDescription>{t("onb.rel.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {d?.isMinor ? <Badge variant="secondary" data-testid="rel-minor">{t("onb.rel.minor")}</Badge> : null}
        {d?.dependentTransition && d.isMinor ? <p className="text-xs text-muted-foreground">{t("onb.rel.transition", { date: when(d.dependentTransition.transitionDate) })}</p> : null}
        {d?.guardianReviewDue ? <p className="rounded-md border border-amber-500 px-3 py-2 text-sm" role="alert" data-testid="rel-review-due">{t("onb.rel.reviewDue")}</p> : null}
        {d && d.items.length === 0 ? <p className="text-sm text-muted-foreground">{t("onb.rel.empty")}</p> : null}
        <ul className="space-y-2">
          {(d?.items ?? []).map((i) => (
            <li key={i.id} className="rounded-lg border p-3 text-sm" data-testid="rel-item" data-status={i.status}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{ar && i.person.nameAr ? i.person.nameAr : i.person.nameEn} <span className="ltr-nums text-muted-foreground" dir="ltr">{i.person.mrn}</span></span>
                <Badge variant={i.status === "ACTIVE" ? "default" : "muted"}>{t(`onb.rel.status.${i.status}`)}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{t(i.direction === "ACTS_FOR_THIS_PATIENT" ? "onb.rel.actsFor" : "onb.rel.actedBy")}: {i.roles.map((r) => t(`onb.rel.roles.${r}`)).join(", ")}</p>
              <p className="text-xs">{i.grants.map((g) => `${t(`onb.rel.scopes.${g.scope}`)} (${when(g.expiresAt)})`).join(" · ")}</p>
              {i.status === "ACTIVE" ? <Button type="button" size="sm" variant="outline" className="mt-2" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)} data-testid="rel-revoke">{t("onb.rel.revoke")}</Button> : null}
            </li>
          ))}
        </ul>
        {!adding ? <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="rel-add">{t("onb.rel.add")}</Button> : (
          <div className="grid gap-3 rounded-lg border p-3" data-testid="rel-form">
            <div className="space-y-1.5">
              <Label htmlFor="rel-search">{t("onb.rel.person")}</Label>
              <Input id="rel-search" value={search} placeholder={t("onb.rel.pickPerson")} onChange={(e) => { setSearch(e.target.value); setPersonId(""); }} />
              {(found.data?.items ?? []).filter((p) => p.id !== patientId).map((p) => (
                <button key={p.id} type="button" className={`block w-full rounded border px-2 py-1 text-start text-sm ${personId === p.id ? "border-primary bg-primary/10" : ""}`} onClick={() => setPersonId(p.id)}>
                  {p.firstNameEn} {p.lastNameEn} <span className="ltr-nums text-muted-foreground" dir="ltr">{p.mrn}</span>
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rel-role">{t("onb.rel.chooseRole")}</Label>
              <select id="rel-role" className={nativeSelectClassName} value={role} onChange={(e) => setRole(e.target.value as RelationshipRole)}>
                {UI_ROLES.map((r) => <option key={r} value={r}>{t(`onb.rel.roles.${r}`)}</option>)}
              </select>
            </div>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("onb.rel.chooseScopes")}</legend>
              {DELEGATION_SCOPES.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={scopes.has(s)} onChange={(e) => setScopes((prev) => { const n = new Set(prev); if (e.target.checked) n.add(s); else n.delete(s); return n; })} />
                  {t(`onb.rel.scopes.${s}`)}
                </label>
              ))}
            </fieldset>
            <div className="space-y-1.5"><Label htmlFor="rel-exp">{t("onb.rel.expires")}</Label><Input id="rel-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></div>
            {err ? <p className="text-sm text-destructive" role="alert">{err}</p> : null}
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={!personId || scopes.size === 0 || save.isPending} onClick={() => save.mutate()} data-testid="rel-save">{t("onb.rel.save")}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>{t("common.cancel", "Cancel")}</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
