import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { apiDownload } from "@/lib/http";
import { useAuthStore } from "@/stores/auth-store";

/** CM10 (clinic.accountant_export): the accountant file per branch and month. Owner, managers and finance; only when the flag is ON. Nothing is filed anywhere. */
const ROLES = new Set(["group_admin", "clinic_admin", "branch_manager", "finance_officer"]);

export function AccountantExportCard({ clinics }: { clinics: { id: string; nameEn: string; nameAr?: string | null }[] }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const flags = useEffectiveFlags();
  const user = useAuthStore((s) => s.user);
  const allowed = Boolean(user?.isTenantOwner) || ROLES.has(String(user?.role ?? ""));
  const on = flags.data?.flags.find((f) => f.key === "clinic.accountant_export")?.effective === true;
  const lastMonth = (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const [clinicId, setClinicId] = useState("");
  const [month, setMonth] = useState(lastMonth);
  const [busy, setBusy] = useState(false);
  if (!on || !allowed || clinics.length === 0) return null;
  const branch = clinicId || clinics[0]!.id;
  const download = async (format: "csv" | "xlsx") => {
    setBusy(true);
    try {
      await apiDownload(`/api/v1/reports/accountant-export?clinicId=${encodeURIComponent(branch)}&month=${month}&format=${format}`, `accounts-${month}.${format}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="accountant-export">
      <CardHeader>
        <CardTitle className="text-base">{t("accountantExport.title")}</CardTitle>
        <CardDescription>{t("accountantExport.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {clinics.length > 1 ? (
          <div className="space-y-1">
            <Label htmlFor="ax-branch">{t("accountantExport.branch")}</Label>
            <select id="ax-branch" className="flex min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm" value={branch} onChange={(e) => setClinicId(e.target.value)}>
              {clinics.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr || c.nameEn : c.nameEn}</option>)}
            </select>
          </div>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="ax-month">{t("accountantExport.month")}</Label>
          <Input id="ax-month" type="month" className="min-h-11 ltr-nums" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <div className="flex items-end gap-2">
          <Button type="button" className="min-h-11" disabled={busy || !month} onClick={() => void download("xlsx")}>{t("accountantExport.xlsx")}</Button>
          <Button type="button" variant="outline" className="min-h-11" disabled={busy || !month} onClick={() => void download("csv")}>{t("accountantExport.csv")}</Button>
        </div>
      </CardContent>
    </Card>
  );
}
