import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/http";

type Steps = { details: boolean; consent: boolean; formsRequired: boolean; formsDone: boolean; onMyWay: boolean };
type View = {
  clinicName: string;
  clinicNameAr: string | null;
  startsAt: string;
  givenName: string;
  givenNameAr: string | null;
  phoneLast4: string;
  steps: Steps;
};

/** CM11 patient page: secret link, no sign-in. Shows the first name and the last four digits only. */
export function PublicPrearrivalPage() {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith("ar");
  const qc = useQueryClient();
  const [signer, setSigner] = useState("");
  const q = useQuery({
    queryKey: ["public-check-in", token],
    queryFn: () => apiGet<View>(`/api/v1/public/check-in/${encodeURIComponent(token)}`),
    retry: false,
    enabled: token.length >= 20,
  });
  const act = useMutation({
    mutationFn: (body: { step: "details" | "consent" | "on_my_way"; signerName?: string }) =>
      apiPost<View>(`/api/v1/public/check-in/${encodeURIComponent(token)}`, body),
    onSuccess: (data) => qc.setQueryData(["public-check-in", token], data),
  });
  const clinic = q.data ? (ar && q.data.clinicNameAr ? q.data.clinicNameAr : q.data.clinicName) : "";
  const name = q.data ? (ar && q.data.givenNameAr ? q.data.givenNameAr : q.data.givenName) : "";
  const when = q.data ? new Date(q.data.startsAt).toLocaleString(ar ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }) : "";
  return (
    <main className="mx-auto min-h-dvh max-w-xl space-y-4 bg-background p-4 text-base" dir={ar ? "rtl" : "ltr"} data-testid="public-check-in-page">
      <header className="flex items-center justify-between gap-2">
        <p className="font-semibold">{clinic || t("prearrival.title")}</p>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => void i18n.changeLanguage(ar ? "en" : "ar")}>{t("physio.public.switchLang")}</Button>
      </header>
      {q.isLoading ? <p aria-busy>{t("physio.public.loading")}</p> : q.isError || !q.data ? <p role="alert">{t("prearrival.linkInvalid")}</p> : (
        <div className="space-y-4">
          <p>{t("prearrival.hello", { name })}</p>
          <p className="text-sm text-muted-foreground">{t("prearrival.when", { when })}{q.data.phoneLast4 ? ` · •••• ${q.data.phoneLast4}` : ""}</p>
          <Button className="min-h-11 w-full" disabled={q.data.steps.details || act.isPending} onClick={() => act.mutate({ step: "details" })}>
            {q.data.steps.details ? t("prearrival.detailsDone") : t("prearrival.confirmDetails")}
          </Button>
          <div className="space-y-2">
            <label className="text-sm" htmlFor="prearrival-signer">{t("prearrival.signer")}</label>
            <Input id="prearrival-signer" value={signer} onChange={(e) => setSigner(e.target.value)} disabled={q.data.steps.consent} autoComplete="name" />
            <Button className="min-h-11 w-full" variant="outline" disabled={q.data.steps.consent || signer.trim().length < 2 || act.isPending} onClick={() => act.mutate({ step: "consent", signerName: signer.trim() })}>
              {q.data.steps.consent ? t("prearrival.consentDone") : t("prearrival.signConsent")}
            </Button>
          </div>
          {q.data.steps.formsRequired && !q.data.steps.formsDone ? <p role="status">{t("prearrival.formsDue")}</p> : null}
          <Button className="min-h-11 w-full" variant="secondary" disabled={q.data.steps.onMyWay || act.isPending} onClick={() => act.mutate({ step: "on_my_way" })}>
            {q.data.steps.onMyWay ? t("prearrival.onMyWayDone") : t("prearrival.onMyWay")}
          </Button>
          {act.isError ? <p role="alert">{t("prearrival.couldNotSave")}</p> : null}
        </div>
      )}
    </main>
  );
}
