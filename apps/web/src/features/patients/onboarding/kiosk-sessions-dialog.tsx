import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useClinicsQuery } from "@/lib/api-hooks";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { ApiError } from "@/lib/http";
import { createKioskSession, getKioskPending, listKioskSessions, revokeKioskSession, type KioskSessionCreated } from "./onboarding-api";
import "./onboarding-i18n";

/** Staff: enable a kiosk session on a branch tablet, end it, see the pending badge. The secret URL is shown once (and as a QR for the tablet's camera). */
export function KioskSessionsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const ar = i18n.language.startsWith("ar");
  const { data: clinics = [] } = useClinicsQuery();
  const [clinicId, setClinicId] = useState("");
  const [created, setCreated] = useState<KioskSessionCreated | null>(null);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branch = clinicId || clinics[0]?.id || "";

  const change = (o: boolean) => { if (!o) { setCreated(null); setQr(""); setError(null); setCopied(false); } onOpenChange(o); };
  useEffect(() => { if (created) void QRCode.toDataURL(created.url, { margin: 1, width: 220 }).then(setQr).catch(() => setQr("")); }, [created]);

  const sessions = useQuery({ queryKey: ["kiosk", "sessions"], queryFn: () => listKioskSessions(), enabled: open, retry: false });
  const pending = useQuery({ queryKey: ["kiosk", "pending"], queryFn: getKioskPending, enabled: open, retry: false, refetchInterval: 15_000 });
  const enable = useMutation({
    mutationFn: () => createKioskSession(branch),
    onSuccess: (r) => { setError(null); setCreated(r); void qc.invalidateQueries({ queryKey: ["kiosk", "sessions"] }); },
    onError: (e) => setError(e instanceof ApiError && e.body && typeof e.body === "object" && (e.body as { code?: string }).code === "FEATURE_DISABLED" ? t("ob.kiosk.disabled") : e instanceof Error ? e.message : t("ob.passport.failed")),
  });
  const revoke = useMutation({ mutationFn: (id: string) => revokeKioskSession(id), onSuccess: () => void qc.invalidateQueries({ queryKey: ["kiosk", "sessions"] }) });
  const name = (id: string) => { const c = clinics.find((x) => x.id === id); return c ? (ar ? c.nameAr || c.nameEn : c.nameEn) : id; };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-w-2xl" data-testid="kiosk-sessions-dialog">
        <DialogHeader>
          <DialogTitle>{t("ob.kiosk.sectionTitle")}</DialogTitle>
          <DialogDescription>{t("ob.kiosk.hint")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-end gap-3">
            {clinics.length > 1 ? (
              <div className="space-y-1">
                <Label htmlFor="kiosk-branch">{t("ob.kiosk.branch")}</Label>
                <select id="kiosk-branch" className={nativeSelectClassName} value={branch} onChange={(e) => setClinicId(e.target.value)}>
                  {clinics.map((c) => <option key={c.id} value={c.id}>{ar ? c.nameAr || c.nameEn : c.nameEn}</option>)}
                </select>
              </div>
            ) : null}
            <Button type="button" disabled={!branch || enable.isPending} onClick={() => enable.mutate()} data-testid="kiosk-enable">{t("ob.kiosk.enable")}</Button>
          </div>
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          {created ? (
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3" data-testid="kiosk-created">
              <p className="text-sm font-medium">{t("ob.kiosk.secretOnce")}</p>
              <div className="flex flex-wrap items-center gap-3">
                {qr ? <img src={qr} alt="" width={220} height={220} className="rounded bg-white p-1" /> : null}
                <div className="min-w-0 flex-1 space-y-2">
                  <a className="block break-all text-sm underline" href={created.url} target="_blank" rel="noreferrer" data-testid="kiosk-url">{t("ob.kiosk.openUrl")}</a>
                  <Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(created.url).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? t("ob.kiosk.copied") : t("ob.kiosk.copy")}</Button>
                </div>
              </div>
            </div>
          ) : null}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{t("ob.kiosk.sessions")}</h3>
            {sessions.data?.items.length ? (
              <ul className="space-y-2">
                {sessions.data.items.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm" data-testid="kiosk-session-row" data-status={s.status}>
                    <span>{name(s.clinicId)} · {t(`ob.kiosk.status.${s.status}`)} · {new Date(s.expiresAt).toLocaleString(ar ? "ar-EG" : "en-GB")}</span>
                    {s.status === "ACTIVE" ? <Button type="button" size="sm" variant="outline" disabled={revoke.isPending} onClick={() => revoke.mutate(s.id)} data-testid="kiosk-revoke">{t("ob.kiosk.revoke")}</Button> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{t("ob.kiosk.none")}</p>}
          </section>
          <section className="space-y-1">
            <p className="text-sm" data-testid="kiosk-pending">{(pending.data?.pendingCount ?? 0) > 0 ? t("ob.kiosk.pending", { count: pending.data?.pendingCount }) : t("ob.kiosk.pendingNone")}</p>
            <Link to="/patients/registration-requests" className="text-sm underline" onClick={() => onOpenChange(false)}>{t("ob.kiosk.inbox")}</Link>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
