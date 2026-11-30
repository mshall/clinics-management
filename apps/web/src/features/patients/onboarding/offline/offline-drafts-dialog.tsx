import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { discardDraft, registerDraftAsNew, syncNow, useOfflineDrafts } from "./offline-store";
import "../onboarding-i18n";

export function OfflineDraftsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const o = useOfflineDrafts(true);
  const ar = i18n.language.startsWith("ar");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="offline-drafts-dialog">
        <DialogHeader>
          <DialogTitle>{t("ob.offline.title")}</DialogTitle>
          <DialogDescription>{t("ob.offline.hint")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {o.drafts.length === 0 ? <p className="text-sm text-muted-foreground">{t("ob.offline.empty")}</p> : null}
          {o.drafts.map((d, i) => (
            <div key={d.id} className="space-y-2 rounded-lg border border-border p-3" data-testid="offline-draft-row" data-state={d.state}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{d.payload.label}</p>
                  <p className="text-xs text-muted-foreground">{t("ob.offline.provisional", { n: i + 1 })} · {t(`ob.offline.state.${d.state}`)} · {t("ob.offline.expires", { when: new Date(d.expiresAt).toLocaleString(ar ? "ar-EG" : "en-GB") })}</p>
                </div>
              </div>
              {d.state === "needs_review" && d.reason ? (
                <div className="space-y-2 text-sm" role="status">
                  <p className="font-medium text-destructive">{t(`ob.offline.reason.${d.reason}`, { defaultValue: d.reason })}</p>
                  {d.payload.review?.candidates.length ? (
                    <div>
                      <p className="text-xs font-semibold">{t("ob.offline.candidates")}</p>
                      <ul className="space-y-1">
                        {d.payload.review.candidates.map((c) => (
                          <li key={c.patientId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span>{ar && c.fullNameAr ? c.fullNameAr : c.fullNameEn} · {c.mrn}{c.birthYear ? ` · ${c.birthYear}` : ""}{c.phoneMasked ? ` · ${c.phoneMasked}` : ""}</span>
                            <Link className="underline" to={`/patients/${c.patientId}`} onClick={() => onOpenChange(false)}>{t("ob.offline.openPatient")}</Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {d.state === "failed" ? <p className="text-sm text-destructive" role="alert">{t("ob.offline.failed")}</p> : null}
              <div className="flex flex-wrap gap-2">
                {d.state === "needs_review" ? <Button type="button" size="sm" variant="outline" onClick={() => void registerDraftAsNew(d.id)} data-testid="offline-register-new">{t("ob.offline.registerAsNew")}</Button> : null}
                <Button type="button" size="sm" variant="ghost" onClick={() => void discardDraft(d.id)} data-testid="offline-discard">{t("ob.offline.discard")}</Button>
              </div>
            </div>
          ))}
        </div>
        <div className="flex justify-between gap-2">
          <Button type="button" variant="outline" disabled={!o.online || o.syncing} onClick={() => void syncNow()} data-testid="offline-sync-now">{t("ob.offline.syncNow")}</Button>
          <Button type="button" onClick={() => onOpenChange(false)}>{t("ob.offline.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
