import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiUrl } from "@/lib/api-url";
import "./lab-orders-i18n";

type View = { status: "VALID" | "EXPIRED" | "CANCELLED" | "SUPERSEDED"; version: number; digestShort: string; clinicName: string; prescriberName: string; patientInitials: string; issuedOn: string; validUntil: string; priority: string; tests: string[] };

async function fetchView(token: string): Promise<View | null> {
  const res = await fetch(apiUrl(`/api/v1/public/lab-orders/verify/${encodeURIComponent(token)}`));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed (${res.status})`);
  return (await res.json()) as View;
}

/** L-P1-1: the laboratory's (or anyone's) check of an issued lab order: state only, initials and test names, no login. */
export function PublicLabOrderVerifyPage() {
  const { token } = useParams();
  const { t, i18n } = useTranslation();
  const rtl = i18n.language === "ar";
  const q = useQuery({ queryKey: ["public-lab-order", token], enabled: Boolean(token), queryFn: () => fetchView(token!), retry: false });
  const valid = q.data?.status === "VALID";
  return (
    <div className="mx-auto max-w-xl p-4 sm:p-8" dir={rtl ? "rtl" : "ltr"} data-testid="public-lab-order">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-lg">{valid ? <BadgeCheck className="size-5 text-primary" /> : <ShieldAlert className="size-5 text-destructive" />}{t("labOrders.verify.title")}</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {q.isPending ? <p>{t("common.loading")}</p> : !q.data ? <p data-testid="lab-verify-notfound">{t("labOrders.verify.notFound")}</p> : (
            <>
              <p className="text-base font-medium" data-testid="lab-verify-status">{t(`labOrders.verify.${q.data.status}`)}</p>
              <p><span className="text-muted-foreground">{t("labOrders.verify.doctor")}: </span>{q.data.prescriberName} · {q.data.clinicName}</p>
              <p dir="ltr" className="text-start"><span className="text-muted-foreground">{t("labOrders.verify.issued")}: </span>{q.data.issuedOn} · {t("labOrders.verify.until")}: {q.data.validUntil} · v{q.data.version} · {q.data.digestShort}</p>
              <p><span className="text-muted-foreground">{t("labOrders.verify.tests")}: </span>{q.data.tests.join(", ")}</p>
              <p className="text-xs text-muted-foreground">{t("labOrders.verify.trust")}</p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
