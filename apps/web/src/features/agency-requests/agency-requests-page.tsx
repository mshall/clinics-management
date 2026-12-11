import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/brand/ui-kit";
import { Button } from "@/components/ui/button";
import { isFlagOn, useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { apiGet, apiPost } from "@/lib/http";

type Row = {
  id: string;
  service: string;
  status: "REQUESTED" | "ACCEPTED";
  preferredAt: string | null;
  scheduledAt: string | null;
  patientName: string | null;
  agency: { nameEn: string; nameAr: string; supportContact: string | null } | null;
};

export function AgencyRequestsPage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith("ar");
  const flags = useEffectiveFlags();
  const on = isFlagOn(flags.data, "clinic.agency_requests");
  const client = useQueryClient();
  const q = useQuery({ queryKey: ["agency-requests"], queryFn: () => apiGet<{ items: Row[] }>("/api/v1/agency-requests"), enabled: on });
  const [open, setOpen] = useState<{ id: string; kind: "ACCEPTED" | "DECLINED" } | null>(null);
  const [when, setWhen] = useState("");
  const send = useMutation({
    mutationFn: (v: { id: string; status: string; scheduledAt?: string }) =>
      apiPost(`/api/v1/agency-requests/${encodeURIComponent(v.id)}/response`, { status: v.status, ...(v.scheduledAt ? { scheduledAt: v.scheduledAt } : {}) }),
    onSettled: () => {
      setOpen(null);
      setWhen("");
      void client.invalidateQueries({ queryKey: ["agency-requests"] });
    },
  });
  const date = (iso: string | null) => (iso ? new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—");

  if (flags.data && !on) return <p className="text-sm text-muted-foreground">{t("agencyRequests.off")}</p>;

  return (
    <div className="space-y-5" data-testid="agency-requests">
      <PageHeader title={t("agencyRequests.title")} description={t("agencyRequests.hint")} />
      {send.isSuccess && <p role="status" className="text-sm text-primary">{t("agencyRequests.sent")}</p>}
      {send.isError && <p role="alert" className="text-sm text-destructive">{t("agencyRequests.failed")}</p>}
      {q.isError ? (
        <p role="alert" className="text-sm text-destructive">{t("agencyRequests.loadFailed")}</p>
      ) : q.data && q.data.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("agencyRequests.empty")}</p>
      ) : (
        <ul className="space-y-3">
          {(q.data?.items ?? []).map((r) => (
            <li key={r.id} className="rounded-xl border border-border bg-card p-4 shadow-kx-1" data-testid="agency-request">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1 text-sm">
                  <p className="text-base font-semibold"><bdi>{r.patientName ?? "—"}</bdi></p>
                  <p>
                    {t(`agencyRequests.services.${r.service}`)} · <span className="text-muted-foreground">{t("agencyRequests.time")}: </span>
                    {date(r.scheduledAt ?? r.preferredAt)}
                  </p>
                  <p className="text-muted-foreground">
                    <bdi>{(ar ? r.agency?.nameAr : r.agency?.nameEn) ?? "—"}</bdi>
                    {r.agency?.supportContact ? <> · <bdi dir="ltr">{r.agency.supportContact}</bdi></> : null}
                  </p>
                </div>
                <span className="rounded-full border border-border px-3 py-1 text-xs font-medium">{t(`agencyRequests.statuses.${r.status}`)}</span>
              </div>
              {open?.id === r.id ? (
                <div className="mt-3 space-y-3 border-t border-border pt-3">
                  <p className="text-sm text-muted-foreground">{t(open.kind === "ACCEPTED" ? "agencyRequests.acceptHint" : "agencyRequests.declineHint")}</p>
                  {open.kind === "ACCEPTED" && (
                    <label className="block max-w-xs space-y-1 text-sm">
                      <span>{t("agencyRequests.when")}</span>
                      <input type="datetime-local" className="h-11 w-full rounded-xl border border-input bg-card px-3" value={when} onChange={(e) => setWhen(e.target.value)} />
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={send.isPending} onClick={() => send.mutate({ id: r.id, status: open.kind, ...(open.kind === "ACCEPTED" && when ? { scheduledAt: new Date(when).toISOString() } : {}) })}>
                      {t("agencyRequests.confirm")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setOpen(null)}>{t("agencyRequests.cancel")}</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.status === "REQUESTED" ? (
                    <>
                      <Button size="sm" onClick={() => setOpen({ id: r.id, kind: "ACCEPTED" })}>{t("agencyRequests.accept")}</Button>
                      <Button size="sm" variant="outline" onClick={() => setOpen({ id: r.id, kind: "DECLINED" })}>{t("agencyRequests.decline")}</Button>
                    </>
                  ) : (
                    <Button size="sm" disabled={send.isPending} onClick={() => send.mutate({ id: r.id, status: "COMPLETED" })}>{t("agencyRequests.complete")}</Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
