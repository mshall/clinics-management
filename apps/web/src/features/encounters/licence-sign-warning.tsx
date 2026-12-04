import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiGet } from "@/lib/http";

/** CM08 (clinic.credential_expiry_v2): before signing, warn when the signer's licence is expired or expires within 7 days. Warn only, never blocks. */
type Warning = { registerCode: string; registrationNumberLast4: string; expiresOn: string; daysLeft: number; level: "WARNING" | "EXPIRED" };

export function LicenceSignWarning({ open }: { open: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["licence-warnings"], queryFn: () => apiGet<{ warnings: Warning[] }>("/api/v1/clinicians/me/verification/licence-warnings"), enabled: open, retry: false, staleTime: 60_000 });
  const list = q.data?.warnings ?? [];
  if (!list.length) return null;
  return (
    <div role="alert" className="rounded-lg border border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning)/0.1)] px-3 py-2 text-sm" data-testid="licence-sign-warning">
      {list.map((w) => (
        <p key={`${w.registerCode}-${w.registrationNumberLast4}`}>
          {w.level === "EXPIRED"
            ? t("licenceWarning.expired", { code: w.registerCode, last4: w.registrationNumberLast4, date: w.expiresOn })
            : t("licenceWarning.soon", { code: w.registerCode, last4: w.registrationNumberLast4, date: w.expiresOn, count: w.daysLeft })}
        </p>
      ))}
      <p className="mt-1 text-muted-foreground">{t("licenceWarning.note")}</p>
    </div>
  );
}
