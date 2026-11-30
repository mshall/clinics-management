import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { isFlagOn, useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { apiErrorMessage } from "@/features/platform/platform-shared";
import {
  createLink,
  FLAG_SELF_REGISTRATION,
  listLinks,
  revokeLink,
  showLink,
  type RegistrationLinkRow,
  type RegistrationLinkWithToken,
} from "@/features/patients/identity/identity-api";
import "@/features/patients/identity/identity-i18n";

/** Branch settings: patient self-registration links. A QR code (or a one-time link) opens a public form; reception reviews every request. */
export function ClinicRegistrationLinksPanel({ clinicId, canEdit }: { clinicId: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: flagData } = useEffectiveFlags();
  const on = isFlagOn(flagData, FLAG_SELF_REGISTRATION);
  const [shown, setShown] = useState<RegistrationLinkWithToken | null>(null);
  const [revoking, setRevoking] = useState<RegistrationLinkRow | null>(null);
  const q = useQuery({ queryKey: ["registration", "links", clinicId], queryFn: () => listLinks(clinicId), enabled: canEdit, retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["registration", "links", clinicId] });

  const create = useMutation({
    mutationFn: (kind: RegistrationLinkRow["kind"]) => createLink(clinicId, kind),
    onSuccess: async (l) => { toast.success(t("pid.links.created")); setShown(l); await refresh(); },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const show = useMutation({ mutationFn: (id: string) => showLink(id), onSuccess: (l) => setShown(l), onError: (e) => toast.error(apiErrorMessage(e)) });
  const revoke = useMutation({
    mutationFn: (id: string) => revokeLink(id),
    onSuccess: async () => { toast.success(t("pid.links.revoked")); setRevoking(null); await refresh(); },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  if (!canEdit) return null;
  return (
    <Card data-testid="registration-links-panel">
      <CardHeader>
        <CardTitle className="text-base">{t("pid.links.title")}</CardTitle>
        <CardDescription>{t("pid.links.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!on ? <p className="text-sm text-muted-foreground">{t("pid.links.disabled")}</p> : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={create.isPending} onClick={() => create.mutate("BRANCH_PERMANENT")} data-testid="registration-link-create-branch">{t("pid.links.createBranch")}</Button>
            <Button type="button" size="sm" variant="outline" disabled={create.isPending} onClick={() => create.mutate("SESSION")} data-testid="registration-link-create-session">{t("pid.links.createSession")}</Button>
          </div>
        )}
        {q.isSuccess && q.data.items.length === 0 ? <p className="text-sm text-muted-foreground">{t("pid.links.empty")}</p> : null}
        <ul className="space-y-2 text-sm">
          {(q.data?.items ?? []).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2" data-testid="registration-link-row" data-status={l.status}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t(`pid.links.kind.${l.kind}`)}</span>
                <Badge variant={l.status === "ACTIVE" ? "secondary" : "muted"}>{t(`pid.links.status.${l.status}`)}</Badge>
                <span className="text-xs text-muted-foreground ltr-nums">{new Date(l.createdAt).toLocaleDateString()}</span>
              </span>
              {l.status === "ACTIVE" ? (
                <span className="flex gap-2">
                  {on ? <Button type="button" size="sm" variant="outline" disabled={show.isPending} onClick={() => show.mutate(l.id)}>{t("pid.links.show")}</Button> : null}
                  <Button type="button" size="sm" variant="outline" onClick={() => setRevoking(l)}>{t("pid.links.revoke")}</Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
      <QrDialog link={shown} onClose={() => setShown(null)} />
      <ConfirmDialog
        open={Boolean(revoking)}
        onOpenChange={(o) => { if (!o) setRevoking(null); }}
        title={t("pid.links.revoke")}
        description={t("pid.links.revokeConfirm")}
        confirmLabel={t("pid.links.revoke")}
        cancelLabel={t("common.cancel", "Cancel")}
        pending={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking.id)}
      />
    </Card>
  );
}

function QrDialog({ link, onClose }: { link: RegistrationLinkWithToken | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [res, setRes] = useState<{ url: string; img: string | null } | null>(null);
  const url = link?.url;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    QRCode.toDataURL(url, { width: 280, margin: 2, errorCorrectionLevel: "M" })
      .then((d) => { if (alive) setRes({ url, img: d }); })
      .catch(() => { if (alive) setRes({ url, img: null }); });
    return () => { alive = false; };
  }, [url]);
  const img = res && res.url === url ? res.img : null;
  const failed = Boolean(res && res.url === url && res.img === null);
  return (
    <Dialog open={Boolean(link)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-sm" data-testid="registration-qr-dialog">
        <DialogHeader>
          <DialogTitle>{link ? t(`pid.links.kind.${link.kind}`) : ""}</DialogTitle>
          <DialogDescription>{t("pid.links.scan")}</DialogDescription>
        </DialogHeader>
        {img ? <img src={img} alt={t("pid.links.scan")} className="mx-auto size-64 rounded-md border bg-white p-2" data-testid="registration-qr-image" /> : null}
        {failed ? <p className="text-sm text-muted-foreground">{t("pid.links.qrFallback")}</p> : null}
        {link ? (
          <div className="space-y-2">
            <p className="break-all rounded-md border bg-muted/30 p-2 text-xs ltr-nums" dir="ltr" data-testid="registration-link-url">{link.url}</p>
            {link.expiresAt ? <p className="text-xs text-muted-foreground">{t("pid.links.expires", { when: new Date(link.expiresAt).toLocaleTimeString() })}</p> : null}
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(link.url).then(() => toast.success(t("pid.links.copied"))).catch(() => undefined); }}>{t("pid.links.copy")}</Button>
              <Button type="button" size="sm" onClick={onClose}>{t("pid.links.close")}</Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
