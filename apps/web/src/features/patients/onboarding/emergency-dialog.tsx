import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useClinicsQuery } from "@/lib/api-hooks";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { registerEmergency, type EmergencyCreated } from "./onboarding-api";
import "./onboarding-i18n";

/** Emergency registration: sex and an age estimate, or nothing. Opens a chart at once; never blocks care. */
export function EmergencyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const ar = i18n.language.startsWith("ar");
  const { data: clinics = [] } = useClinicsQuery();
  const [sex, setSex] = useState<"" | "M" | "F">("");
  const [age, setAge] = useState("");
  const [branch, setBranch] = useState("");
  const [done, setDone] = useState<EmergencyCreated | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = (o: boolean) => { if (!o) { setDone(null); setSex(""); setAge(""); setError(null); } onOpenChange(o); };
  const open_ = useMutation({
    mutationFn: () => registerEmergency({ ...(sex ? { gender: sex } : {}), ...(age.trim() && Number.isFinite(Number(age)) ? { approxAgeYears: Math.max(0, Math.min(120, Math.round(Number(age)))) } : {}), ...((branch || clinics[0]?.id) ? { homeBranchId: branch || clinics[0]?.id } : {}) }),
    onSuccess: (r) => { setDone(r); void qc.invalidateQueries({ queryKey: ["patients"] }); void qc.invalidateQueries({ queryKey: ["patients", "emergency"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : t("ob.passport.failed")),
  });
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md" data-testid="emergency-dialog">
        <DialogHeader>
          <DialogTitle>{t("ob.emergency.title")}</DialogTitle>
          <DialogDescription>{t("ob.emergency.hint")}</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3" role="status" data-testid="emergency-done">
            <p className="font-medium ltr-nums">{t("ob.emergency.created", { mrn: done.mrn })}</p>
            <div className="flex gap-2">
              <Button asChild><Link to={`/patients/${done.id}`} onClick={() => close(false)} data-testid="emergency-open-chart">{t("ob.emergency.openChart")}</Link></Button>
              <Button type="button" variant="ghost" onClick={() => close(false)}>{t("ob.passport.close")}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="em-sex">{t("ob.emergency.sex")}</Label>
              <select id="em-sex" className={nativeSelectClassName} value={sex} onChange={(e) => setSex(e.target.value as "" | "M" | "F")} data-testid="emergency-sex">
                <option value="">{t("ob.emergency.unknown")}</option>
                <option value="M">{t("ob.emergency.male")}</option>
                <option value="F">{t("ob.emergency.female")}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="em-age">{t("ob.emergency.age")}</Label>
              <Input id="em-age" type="number" inputMode="numeric" min={0} max={120} value={age} onChange={(e) => setAge(e.target.value)} className="ltr-nums" data-testid="emergency-age" />
            </div>
            {clinics.length > 1 ? (
              <div className="space-y-1.5">
                <Label htmlFor="em-branch">{t("ob.emergency.branch")}</Label>
                <select id="em-branch" className={nativeSelectClassName} value={branch || clinics[0]?.id || ""} onChange={(e) => setBranch(e.target.value)}>
                  {clinics.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr || c.nameEn : c.nameEn}</option>)}
                </select>
              </div>
            ) : null}
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            <Button type="button" className="w-full" disabled={open_.isPending} onClick={() => open_.mutate()} data-testid="emergency-submit">{t("ob.emergency.open")}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
