import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiGet, apiPut } from "@/lib/http";

interface ErxSettings { erxValidityDays: number | null; effectiveValidityDays: number; effectiveSource: "ORG" | "MARKET" | "DEFAULT"; minDays: number; maxDays: number; defaultDays: number }

/** Organisation prescription validity (founder 30 Nov 2026): days a prescription stays dispensable, 1 to 90, default 14. Org admin, org operations admin and owner. Blank = follow the market, then the default. */
export function OrgErxValidityCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "erx-settings"], queryFn: () => apiGet<ErxSettings>("/api/v1/admin/erx-settings") });
  const [local, setLocal] = useState<string | null>(null);
  const stored = data?.erxValidityDays == null ? "" : String(data.erxValidityDays);
  const value = local ?? stored;
  const n = value.trim() === "" ? null : Number(value);
  const min = data?.minDays ?? 1;
  const max = data?.maxDays ?? 90;
  const valid = n === null || (Number.isInteger(n) && n >= min && n <= max);
  const save = useMutation({
    mutationFn: (v: number | null) => apiPut<ErxSettings>("/api/v1/admin/erx-settings", { erxValidityDays: v }),
    onSuccess: async () => { setLocal(null); await qc.invalidateQueries({ queryKey: ["admin", "erx-settings"] }); toast.success(t("admin.erxValiditySaved")); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  return (
    <Card data-testid="erx-validity-card">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-base">{t("admin.erxValidityTitle")}</CardTitle>
        <CardDescription>{t("admin.erxValidityHint", { min, max })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="block text-sm font-medium" htmlFor="erx-validity-days">{t("admin.erxValidityLabel")}</label>
        <input id="erx-validity-days" type="number" inputMode="numeric" min={min} max={max} step={1} value={value} placeholder={String(data?.defaultDays ?? 14)} data-testid="erx-validity-input" onChange={(e) => setLocal(e.target.value)} className="h-11 w-32 rounded-md border border-border bg-background px-3 text-base" aria-invalid={!valid} />
        {!valid ? <p className="text-xs text-destructive" role="alert">{t("admin.erxValidityInvalid", { min, max })}</p> : null}
        <p className="text-xs text-muted-foreground" data-testid="erx-validity-effective">{data ? t("admin.erxValidityEffective", { days: data.effectiveValidityDays, source: t(`admin.erxValiditySource.${data.effectiveSource}`) }) : ""}</p>
        <Button type="button" disabled={local === null || local === stored || !valid || save.isPending} data-testid="erx-validity-save" onClick={() => save.mutate(n)}>{t("common.save", "Save")}</Button>
      </CardContent>
    </Card>
  );
}
