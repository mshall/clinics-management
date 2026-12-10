import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import "./command-center-i18n";
import { useCommandCenter } from "./command-center-api";

/** Renders nothing unless the server has the command center switched on for this user. */
export function CommandCenterCard() {
  const { t, i18n } = useTranslation();
  const q = useCommandCenter(i18n.language);
  if (!q.data) return null;
  return (
    <Button asChild variant="outline" data-testid="cc-card">
      <Link to="/command-center">{t("commandCenter.open")}</Link>
    </Button>
  );
}
