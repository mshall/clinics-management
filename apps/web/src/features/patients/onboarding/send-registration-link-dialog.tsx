import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isFlagOn, useEffectiveFlags } from "@/features/flags/use-effective-flags";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { ApiError } from "@/lib/http";
import { createInvite, FLAG_WHATSAPP_ONBOARDING, listInvites, type InviteChannel } from "./onboarding-api";
import "./onboarding-i18n";

function codeOf(e: unknown): string | undefined {
  return e instanceof ApiError && e.body && typeof e.body === "object" ? (e.body as { code?: string }).code : undefined;
}

export type SendRegistrationLinkProps = {
  /** Send to the patient on this appointment: the server reads their phone and email. */
  appointmentId?: string;
  /** Send to this existing patient: the server reads their phone and email and checks their messaging consent. */
  patientId?: string;
  /** Branch the patient registers at (needed when there is no appointment). */
  clinicId?: string;
  defaultPhone?: string;
  defaultEmail?: string;
  testId?: string;
  variant?: "outline" | "default" | "ghost";
};

/** Entry point shown only when patients.whatsapp_onboarding is ON (the server enforces it either way). */
export function SendRegistrationLinkButton(props: SendRegistrationLinkProps) {
  const { t } = useTranslation();
  const { data: flags } = useEffectiveFlags();
  const [open, setOpen] = useState(false);
  if (!isFlagOn(flags, FLAG_WHATSAPP_ONBOARDING)) return null;
  return (
    <>
      <Button type="button" size="sm" variant={props.variant ?? "outline"} onClick={() => setOpen(true)} data-testid={props.testId ?? "send-registration-link"}>
        <Send className="me-2 size-4" aria-hidden />
        {t("onb.invite.action")}
      </Button>
      <SendRegistrationLinkDialog open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}

export function SendRegistrationLinkDialog({ open, onOpenChange, appointmentId, patientId, clinicId, defaultPhone, defaultEmail }: SendRegistrationLinkProps & { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [phone, setPhone] = useState(defaultPhone ?? "");
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [channel, setChannel] = useState<InviteChannel>("WHATSAPP");
  const [locale, setLocale] = useState<"ar" | "en">(i18n.language.startsWith("ar") ? "ar" : "en");
  const [hours, setHours] = useState(24);
  const [error, setError] = useState<string | null>(null);

  const recent = useQuery({ queryKey: ["registration-invites", appointmentId ?? clinicId ?? "all"], queryFn: () => listInvites(appointmentId ? { appointmentId } : { clinicId }), enabled: open, refetchInterval: open ? 15_000 : false });

  const send = useMutation({
    mutationFn: () => createInvite({ ...(appointmentId ? { appointmentId } : patientId ? { patientId, clinicId } : { phone: phone.trim(), clinicId }), ...(email.trim() ? { email: email.trim() } : {}), channel, locale, expiresInHours: hours }),
    onSuccess: async () => {
      setError(null);
      toast.success(t("onb.invite.sentTitle"));
      await qc.invalidateQueries({ queryKey: ["registration-invites"] });
    },
    onError: (e) => {
      const code = codeOf(e);
      setError(code && t(`onb.invite.errors.${code}`, { defaultValue: "" }) ? t(`onb.invite.errors.${code}`) : e instanceof ApiError ? e.message : t("onb.invite.errors.NO_DELIVERABLE_CHANNEL"));
    },
  });

  const canSend = (appointmentId || patientId || phone.trim().length >= 5) && (appointmentId || clinicId) && !send.isPending;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="send-registration-link-dialog">
        <DialogHeader>
          <DialogTitle>{t("onb.invite.title")}</DialogTitle>
          <DialogDescription>{t("onb.invite.hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {appointmentId || patientId ? (
            <p className="text-sm text-muted-foreground">{t("onb.invite.usingAppointment")}</p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="inv-phone">{t("onb.invite.phone")}</Label>
              <Input id="inv-phone" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="invite-phone" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="inv-email">{t("onb.invite.email")}</Label>
            <Input id="inv-email" dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={Boolean(appointmentId || patientId)} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="inv-channel">{t("onb.invite.channel")}</Label>
              <select id="inv-channel" className={nativeSelectClassName} value={channel} onChange={(e) => setChannel(e.target.value as InviteChannel)} data-testid="invite-channel">
                {(["WHATSAPP", "SMS", "EMAIL"] as const).map((c) => <option key={c} value={c}>{t(`onb.invite.channels.${c}`)}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-lang">{t("onb.invite.language")}</Label>
              <select id="inv-lang" className={nativeSelectClassName} value={locale} onChange={(e) => setLocale(e.target.value as "ar" | "en")} data-testid="invite-locale">
                <option value="ar">{t("onb.invite.langAr")}</option>
                <option value="en">{t("onb.invite.langEn")}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-hours">{t("onb.invite.expires")}</Label>
              <select id="inv-hours" className={nativeSelectClassName} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {[1, 6, 24, 48, 72].map((h) => <option key={h} value={h}>{t("onb.invite.hours", { n: h })}</option>)}
              </select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("onb.invite.chain")}</p>
          {error ? <p className="text-sm text-destructive" role="alert" data-testid="invite-error">{error}</p> : null}

          <div className="space-y-1.5" data-testid="invite-list">
            <p className="text-sm font-medium">{t("onb.invite.recent")}</p>
            {recent.data?.items.length ? (
              <ul className="space-y-1 text-sm">
                {recent.data.items.slice(0, 5).map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2" data-testid="invite-row" data-status={i.status}>
                    <Badge variant={i.status === "COMPLETED" ? "default" : i.status === "FAILED" || i.status === "EXPIRED" ? "muted" : "secondary"}>{t(`onb.invite.status.${i.status}`)}</Badge>
                    <span>{t(`onb.invite.channels.${i.channel}`)}</span>
                    <span className="ltr-nums text-muted-foreground" dir="ltr">{i.contact}</span>
                    {i.reminderCount ? <span className="text-xs text-muted-foreground">{t("onb.invite.reminders", { n: i.reminderCount })}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{t("onb.invite.none")}</p>}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" disabled={!canSend} onClick={() => send.mutate()} data-testid="invite-send">
            <Send className="me-2 size-4" aria-hidden />
            {send.isPending ? t("onb.invite.sending") : t("onb.invite.send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
