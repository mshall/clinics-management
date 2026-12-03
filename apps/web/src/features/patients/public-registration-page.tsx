import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { nativeSelectClassName } from "@/lib/form-control-styles";
import { ApiError } from "@/lib/http";
import i18n from "@/lib/i18n";
import { LOCALE_COOKIE_NAME } from "@/lib/locale-cookie";
import { fetchPublicRegistration, newIdempotencyKey, submitPublicRegistration } from "./identity/identity-api";
import "./identity/identity-i18n";

/** Has the visitor ever picked a language? (readStoredLocale falls back to English, which cannot tell "chose English" from "never chose".) */
function hasLocalePreference(): boolean {
  try { if (document.cookie.split(";").some((c) => c.trim().startsWith(`${LOCALE_COOKIE_NAME}=`))) return true; } catch { /* ignore */ }
  try { return localStorage.getItem("cms_locale") !== null; } catch { return false; }
}

const codeOf = (e: unknown): string | undefined => (e instanceof ApiError && e.body && typeof e.body === "object" ? (e.body as { code?: string }).code : undefined);

/** Public self-registration (no login, mobile first). Arabic by default with an English toggle. Sends the form to reception for review: nothing is saved to a patient file from here. */
export function PublicRegistrationPage() {
  const { token = "" } = useParams();
  const { t, i18n: i } = useTranslation();
  const ar = i.language.startsWith("ar");
  const keyRef = useRef(newIdempotencyKey()); // one key per form: a double tap or a retry returns the first answer
  const [f, setF] = useState({ nameAr: "", nameEn: "", phone: "", nationalId: "", dob: "", sex: "", locality: "", email: "" });
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => { if (!hasLocalePreference()) void i18n.changeLanguage("ar"); }, []);

  const info = useQuery({ queryKey: ["public-registration", token], queryFn: () => fetchPublicRegistration(token), enabled: Boolean(token), retry: false });
  const send = useMutation({
    mutationFn: () => {
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(f)) if (v.trim()) fields[k] = v.trim();
      return submitPublicRegistration(token, { fields, consentAccepted: true, idempotencyKey: keyRef.current });
    },
    onSuccess: (r) => setDone(r.queueRef),
    onError: (e) => {
      const c = codeOf(e);
      setErr(c === "REGISTRATION_LINK_UNAVAILABLE" ? t("pid.reg.unavailable") : c === "FEATURE_DISABLED" ? t("pid.reg.disabled") : e instanceof ApiError && e.status === 429 ? t("pid.reg.tooMany") : t("pid.reg.error"));
    },
  });

  const submit = () => {
    setErr(null);
    if (!f.nameAr.trim() && !f.nameEn.trim()) return setErr(t("pid.reg.nameRequired"));
    if (f.phone.replace(/\D/g, "").length < 7) return setErr(t("pid.reg.phoneRequired"));
    if (!consent) return setErr(t("pid.reg.consentRequired"));
    send.mutate();
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  const shell = (body: React.ReactNode) => (
    <div className="mx-auto min-h-dvh max-w-lg space-y-4 px-4 py-6 sm:py-10" data-testid="public-registration-page">
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant={ar ? "default" : "outline"} onClick={() => void i18n.changeLanguage("ar")} aria-pressed={ar}>العربية</Button>
        <Button type="button" size="sm" variant={!ar ? "default" : "outline"} onClick={() => void i18n.changeLanguage("en")} aria-pressed={!ar}>English</Button>
      </div>
      {body}
    </div>
  );

  if (info.isPending) return shell(<p className="text-center text-sm text-muted-foreground">{t("pid.reg.loading")}</p>);
  if (info.isError || !info.data) {
    return shell(<Card><CardContent className="p-6 text-center" data-testid="public-registration-unavailable"><p>{codeOf(info.error) === "FEATURE_DISABLED" ? t("pid.reg.disabled") : t("pid.reg.unavailable")}</p></CardContent></Card>);
  }
  const clinic = ar ? info.data.clinicNameAr || info.data.clinicNameEn : info.data.clinicNameEn;
  const branch = ar ? info.data.branchNameAr || info.data.branchNameEn : info.data.branchNameEn;

  if (done) {
    return shell(
      <Card><CardHeader><CardTitle>{t("pid.reg.thanks")}</CardTitle></CardHeader>
        <CardContent className="space-y-3" data-testid="public-registration-done">
          <p className="text-sm text-muted-foreground">{t("pid.reg.codeLabel")}</p>
          <p className="text-4xl font-bold tracking-widest ltr-nums" dir="ltr" data-testid="public-registration-code">{done}</p>
          <p className="text-sm">{t("pid.reg.codeHelp")}</p>
        </CardContent></Card>,
    );
  }

  return shell(
    <Card>
      <CardHeader>
        <p className="text-xs text-muted-foreground">{t("pid.reg.branch", { clinic, branch })}</p>
        <CardTitle className="text-xl">{t("pid.reg.title")}</CardTitle>
        <p className="text-sm text-muted-foreground">{t("pid.reg.subtitle")}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5"><Label htmlFor="reg-f-nameAr">{t("pid.reg.nameAr")}</Label><Input id="reg-f-nameAr" value={f.nameAr} onChange={set("nameAr")} dir="rtl" autoComplete="name" maxLength={200} data-testid="reg-name-ar" /></div>
        <div className="space-y-1.5"><Label htmlFor="reg-f-nameEn">{t("pid.reg.nameEn")}</Label><Input id="reg-f-nameEn" value={f.nameEn} onChange={set("nameEn")} dir="ltr" maxLength={200} data-testid="reg-name-en" /></div>
        <div className="space-y-1.5"><Label required htmlFor="reg-f-phone">{t("pid.reg.phone")}</Label><Input id="reg-f-phone" aria-required="true" value={f.phone} onChange={set("phone")} dir="ltr" className="ltr-nums" inputMode="tel" autoComplete="tel" maxLength={40} data-testid="reg-phone" /></div>
        <div className="space-y-1.5"><Label htmlFor="reg-f-nationalId">{t("pid.reg.nationalId")}</Label><Input id="reg-f-nationalId" value={f.nationalId} onChange={set("nationalId")} dir="ltr" className="ltr-nums" inputMode="numeric" maxLength={40} data-testid="reg-national-id" /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="reg-f-dob">{t("pid.reg.dob")}</Label><Input id="reg-f-dob" type="date" value={f.dob} onChange={set("dob")} className="ltr-nums" /></div>
          <div className="space-y-1.5"><Label htmlFor="reg-f-sex">{t("pid.reg.sex")}</Label>
            <select id="reg-f-sex" className={nativeSelectClassName} value={f.sex} onChange={set("sex")}><option value="">{"—"}</option><option value="male">{t("pid.reg.male")}</option><option value="female">{t("pid.reg.female")}</option></select>
          </div>
        </div>
        <div className="space-y-1.5"><Label htmlFor="reg-f-locality">{t("pid.reg.locality")}</Label><Input id="reg-f-locality" value={f.locality} onChange={set("locality")} maxLength={120} /></div>
        <div className="space-y-1.5"><Label htmlFor="reg-f-email">{t("pid.reg.email")}</Label><Input id="reg-f-email" value={f.email} onChange={set("email")} dir="ltr" inputMode="email" autoComplete="email" maxLength={254} /></div>
        <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3 text-sm">
          <p className="font-medium">{t("pid.reg.consent.noticeTitle")}</p>
          {/* NEEDS_HUMAN: legal wording from counsel replaces this placeholder before launch. */}
          <p className="text-xs text-muted-foreground" data-testid="reg-consent-notice">{t("pid.reg.consent.notice")}</p>
          <p className="text-xs text-muted-foreground ltr-nums">{t("pid.reg.consent.version", { version: info.data.consentNoticeVersion })}</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="reg-consent" /><span>{t("pid.reg.consent.label")}</span></label>
        </div>
        {err ? <p className="text-sm text-destructive" role="alert" data-testid="reg-error">{err}</p> : null}
        <Button type="button" className="w-full" size="lg" disabled={send.isPending} onClick={submit} data-testid="reg-submit">{send.isPending ? t("pid.reg.sending") : t("pid.reg.submit")}</Button>
      </CardContent>
    </Card>,
  );
}
