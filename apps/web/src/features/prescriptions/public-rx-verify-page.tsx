import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiUrl } from "@/lib/api-url";
import { localeForLanguage } from "@/lib/locale-display";
import { printedItemLabel, type PrintedRxItem } from "@/lib/prescription-print";

type Verdict = "GREEN" | "AMBER" | "RED" | "UNKNOWN";
const VERDICT_KEYS = ["authenticity", "cryptographicIntegrity", "certificateValidityAtSigning", "timestampEvidence", "lifecycleStatus", "dispensingEligibility", "regulatoryEligibility", "remainingQuantity"] as const;
type VerdictFields = { verdicts?: Record<(typeof VERDICT_KEYS)[number], Verdict>; overall?: Verdict };

type RxVerification =
  | {
      status: "VALID";
      clinicNameEn: string;
      clinicNameAr: string | null;
      doctorName: string;
      patientInitials: string;
      signedAt: string;
      items: PrintedRxItem[];
      expiresAt: string;
      version: number;
      digestShort: string;
      legacy: boolean;
    } & VerdictFields
  | ({ status: "EXPIRED" | "REVOKED" | "SUPERSEDED" } & VerdictFields);

class RateLimited extends Error {}

async function fetchVerification(token: string): Promise<RxVerification | null> {
  const res = await fetch(apiUrl(`/api/v1/public/rx/verify/${encodeURIComponent(token)}`));
  if (res.status === 404) return null;
  if (res.status === 429) throw new RateLimited();
  if (!res.ok) throw new Error(`Failed (${res.status})`);
  return (await res.json()) as RxVerification;
}

/** WP4: the eight verdicts and the derived overall. Shown only when the API sent them (flag ERX_VERDICT_MODEL). Colour is never the only signal: every row has its word. */
function VerdictPanel({ overall, verdicts }: Required<VerdictFields>) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border border-border p-3" data-testid="rx-verify-verdicts" data-overall={overall}>
      <p className="mb-2 font-medium" data-testid="rx-verify-overall">{t(`rxVerify.overall_${overall}`)}</p>
      <ul className="space-y-1">
        {VERDICT_KEYS.map((k) => (
          <li key={k} className="flex justify-between gap-2" data-verdict={verdicts[k]}>
            <span className="text-muted-foreground">{t(`rxVerify.k_${k}`)}</span>
            <span className="font-medium">{t(`rxVerify.v_${verdicts[k]}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** CL-03: pharmacy-facing check of a signed prescription (no login). */
export function PublicRxVerifyPage() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  // the page URL carries the token: keep it out of search indexes and out of Referer headers
  useEffect(() => {
    const added = [["robots", "noindex, nofollow, noarchive"], ["referrer", "no-referrer"]].map(([name, content]) => {
      const m = document.createElement("meta"); m.name = name!; m.content = content!; document.head.appendChild(m); return m;
    });
    return () => added.forEach((m) => m.remove());
  }, []);
  const lang = localeForLanguage(i18n.language);
  const rtl = i18n.language === "ar";
  const { data, isPending, isError, error } = useQuery({
    queryKey: ["public-rx-verify", token],
    enabled: Boolean(token),
    queryFn: () => fetchVerification(token!),
    retry: false,
  });

  const shell = (children: React.ReactNode) => (
    <div className="mx-auto max-w-xl p-4 sm:p-8" dir={rtl ? "rtl" : "ltr"}>
      {children}
    </div>
  );

  if (isPending && token) return shell(<p className="text-sm text-muted-foreground">{t("common.loading")}</p>);
  const res429 = error instanceof RateLimited;
  if (!token || isError || !data || data.status !== "VALID") {
    const msg =
      data?.status === "EXPIRED"
        ? t("rxVerify.expired")
        : data?.status === "REVOKED"
          ? t("rxVerify.revoked")
          : data?.status === "SUPERSEDED"
            ? t("rxVerify.superseded")
            : res429
              ? t("rxVerify.tooMany")
              : t("rxVerify.notFound");
    return shell(
      <Card data-testid="rx-verify-invalid">
        <CardContent className="flex items-start gap-3 p-6">
          <ShieldAlert className="h-6 w-6 shrink-0 text-destructive" aria-hidden />
          <div className="space-y-3">
            <p className="text-sm">{msg}</p>
            {data?.verdicts && data.overall ? <VerdictPanel overall={data.overall} verdicts={data.verdicts} /> : null}
          </div>
        </CardContent>
      </Card>,
    );
  }

  const clinicName = rtl ? data.clinicNameAr || data.clinicNameEn : data.clinicNameEn;
  return shell(
    <Card data-testid="rx-verify-valid">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          {data.overall && data.overall !== "GREEN" ? <ShieldAlert className="h-6 w-6 text-amber-600" aria-hidden /> : <BadgeCheck className="h-6 w-6 text-[hsl(var(--success))]" aria-hidden />}
          {data.overall && data.overall !== "GREEN" ? t(`rxVerify.overall_${data.overall}`) : t("rxVerify.valid")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {data.verdicts && data.overall ? <VerdictPanel overall={data.overall} verdicts={data.verdicts} /> : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("rxVerify.clinic")}</dt>
          <dd className="font-medium">{clinicName}</dd>
          <dt className="text-muted-foreground">{t("rxVerify.doctor")}</dt>
          <dd className="font-medium">{data.doctorName}</dd>
          <dt className="text-muted-foreground">{t("rxVerify.patient")}</dt>
          <dd className="font-medium">{data.patientInitials}</dd>
          <dt className="text-muted-foreground">{t("rxVerify.date")}</dt>
          <dd className="font-medium">{new Date(`${data.signedAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString(lang, { timeZone: "UTC" })}</dd>
        </dl>
        <div>
          <p className="mb-2 font-medium">{t("rxVerify.items")}</p>
          <ol className="space-y-2">
            {data.items.map((item, idx) => (
              <li key={idx} className="rounded-md border border-border p-2">
                <p className="font-medium" dir="ltr">
                  {printedItemLabel(item)}
                </p>
                <p className="text-muted-foreground" dir="ltr">
                  {[item.dosage, item.frequency, item.duration].filter(Boolean).join(" · ")}
                </p>
                {item.instructionsAr ? <p dir="rtl">{item.instructionsAr}</p> : null}
                {item.instructions ? <p className="text-muted-foreground">{item.instructions}</p> : null}
              </li>
            ))}
          </ol>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("rxVerify.expiresAt", { date: new Date(`${data.expiresAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString(lang, { timeZone: "UTC" }) })}
        </p>
        <p className="text-xs text-muted-foreground" data-testid="rx-verify-version" dir="ltr">
          {data.legacy
            ? t("rxVerify.legacy", { version: data.version, digest: data.digestShort })
            : t("rxVerify.version", { version: data.version, digest: data.digestShort })}
        </p>
      </CardContent>
    </Card>,
  );
}
