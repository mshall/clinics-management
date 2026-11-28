import { useTranslation } from "react-i18next";
import { EmptyState } from "@/brand/ui-kit";
import { Button } from "@/components/ui/button";
import { marketingErrorKind } from "./provider-marketing-logic";

/**
 * A failed load of a Growth section. When the server answers 403 FEATURE_DISABLED the section is switched off for this organisation (a Kiorly feature flag, not a fault):
 * say so plainly, with no retry button, instead of a generic "could not load".
 */
export function LoadFailure({ error, onRetry, testId }: { error: unknown; onRetry: () => void; testId?: string }) {
  const { t } = useTranslation();
  if (marketingErrorKind(error) === "disabled") {
    return <div data-testid={testId ?? "feature-off"}><EmptyState compact title={t("growth.pm.common.offTitle")} description={t("growth.pm.common.offBody")} /></div>;
  }
  return <EmptyState tone="error" compact title={t("growth.pm.common.error")} action={<Button size="sm" variant="outline" onClick={onRetry}>{t("growth.pm.common.retry")}</Button>} />;
}
