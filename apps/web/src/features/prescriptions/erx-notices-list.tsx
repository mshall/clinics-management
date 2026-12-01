import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { apiGet, apiPost } from "@/lib/http";
import { noticeI18nKey, noticesForVisit, type ErxNoticeDto, type ErxNoticeKind } from "./erx-notices";

/** What happened to this visit's prescription after it was issued (cancelled or replaced by someone else, the patient chose a pharmacy). Hidden when there is nothing. */
export function ErxNoticesList({ encounterId }: { encounterId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["erx-notices"], queryFn: () => apiGet<{ unread: number; items: ErxNoticeDto[] }>("/api/v1/erx-notices"), retry: false });
  const read = useMutation({ mutationFn: (id: string) => apiPost(`/api/v1/erx-notices/${id}/read`, {}), onSuccess: () => void qc.invalidateQueries({ queryKey: ["erx-notices"] }) });
  const items = noticesForVisit(q.data?.items, encounterId);
  if (!items.length) return null;
  return (
    <div className="w-full" data-testid="erx-notices">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Bell className="h-3.5 w-3.5" aria-hidden />{t("erx.notice.title")}</p>
      <ul className="mt-1 space-y-1">
        {items.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-2 rounded-md border border-border/60 bg-background px-2 py-1 text-xs" data-testid={`erx-notice-${n.kind}`} data-unread={n.readAt ? "false" : "true"}>
            <span className={n.readAt ? "" : "font-semibold"}>{t(noticeI18nKey(n.kind as ErxNoticeKind), { pharmacy: n.pharmacyName ?? "", version: n.version ?? 1 })}</span>
            <span className="text-muted-foreground">{new Date(n.createdAt).toLocaleString(i18n.language)}</span>
            {n.readAt ? null : <Button type="button" variant="ghost" size="sm" className="ms-auto h-6 px-2 text-xs" onClick={() => read.mutate(n.id)} disabled={read.isPending}>{t("erx.notice.markRead")}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
