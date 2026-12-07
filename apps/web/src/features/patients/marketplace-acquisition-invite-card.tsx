import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApiError, apiGet, apiPost } from "@/lib/http";
import { canEditPatientDetails } from "@/lib/patient-edit-policy";
import { useAuthStore } from "@/stores/auth-store";

type InviteRow = {
  id: string;
  state: string;
  expiresAt: string;
  createdAt: string;
  sentAt: string | null;
};

type Props = { patientId: string };

/**
 * ADR-110 staff permission UI. Hidden while patients.marketplace_acquisition is OFF (403 FEATURE_DISABLED).
 * Authorize/decline/mint-queue only — never calls send.
 */
export function MarketplaceAcquisitionInviteCard({ patientId }: Props) {
  const { t } = useTranslation();
  const role = useAuthStore((s) => s.user?.role);
  const navTabKeys = useAuthStore((s) => s.user?.navTabKeys);
  const navTabAccessModes = useAuthStore((s) => s.user?.navTabAccessModes);
  const canEdit = canEditPatientDetails(role, navTabKeys, navTabAccessModes);
  const orgName = useAuthStore((s) => s.user?.tenantName) ?? "Clinic";
  const tenantId = useAuthStore((s) => s.user?.tenantId) ?? "org";
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: ["marketplace-acquisition-invites", patientId],
    queryFn: () => apiGet<InviteRow[]>(`/api/v1/patients/${patientId}/marketplace-invites`),
    retry: false,
  });

  const disabled =
    list.error instanceof ApiError &&
    list.error.status === 403 &&
    typeof list.error.body === "object" &&
    list.error.body !== null &&
    (list.error.body as { code?: string }).code === "FEATURE_DISABLED";

  const request = useMutation({
    mutationFn: () => apiPost<InviteRow>(`/api/v1/patients/${patientId}/marketplace-invites`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["marketplace-acquisition-invites", patientId] }),
  });

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "AUTHORIZE" | "DECLINE" | "CANCEL" }) =>
      apiPost(`/api/v1/patients/${patientId}/marketplace-invites/${id}/actions`, { action }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["marketplace-acquisition-invites", patientId] }),
  });

  const mint = useMutation({
    mutationFn: (id: string) =>
      apiPost(`/api/v1/patients/${patientId}/marketplace-invites/${id}/mint-queue`, {
        providerDisplayName: orgName,
        orgRefHash: tenantId.slice(0, 16),
        locale: "ar",
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["marketplace-acquisition-invites", patientId] }),
  });

  if (disabled) return null;

  return (
    <Card data-testid="marketplace-acquisition-invite-card">
      <CardHeader>
        <CardTitle className="text-base">{t("acqInvite.title", "Kiorex invitation permission")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(
            "acqInvite.hint",
            "Request and authorize permission before any optional Kiorex activation link. Messages are never sent from this screen.",
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {list.isPending ? (
          <p className="text-sm text-muted-foreground">{t("common.loading", "Loading…")}</p>
        ) : list.isError ? (
          <p className="text-sm text-destructive">{t("acqInvite.loadError", "Could not load invitation permissions.")}</p>
        ) : (
          <>
            {(list.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("acqInvite.empty", "No invitation permission requests yet.")}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {(list.data ?? []).map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 pb-2">
                    <span>
                      {row.state}
                      {row.sentAt ? ` · ${t("acqInvite.sent", "sent")}` : ` · ${t("acqInvite.unsent", "unsent")}`}
                    </span>
                    {canEdit && row.state === "PERMISSION_PENDING" ? (
                      <span className="flex gap-2">
                        <Button size="sm" variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ id: row.id, action: "AUTHORIZE" })}>
                          {t("acqInvite.authorize", "Authorize")}
                        </Button>
                        <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: row.id, action: "DECLINE" })}>
                          {t("acqInvite.decline", "Decline")}
                        </Button>
                      </span>
                    ) : null}
                    {canEdit && (row.state === "AUTHORIZED" || row.state === "QUEUED") ? (
                      <Button size="sm" variant="secondary" disabled={mint.isPending} onClick={() => mint.mutate(row.id)}>
                        {t("acqInvite.mintQueue", "Mint local claim")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canEdit ? (
              <Button disabled={request.isPending} onClick={() => request.mutate()}>
                {t("acqInvite.request", "Request invitation permission")}
              </Button>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
