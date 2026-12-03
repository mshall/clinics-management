import { useState } from "react";
import { AdminGovernanceAudit } from "./admin-governance-audit";
import { AdminGovernanceIntegrationFailures } from "./admin-governance-integration-failures";
import { AdminGovernanceOutbox } from "./admin-governance-outbox";
import { AdminGovernanceWhatsappFailures } from "./admin-governance-whatsapp-failures";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

type GovernanceTab = "audit" | "integration-failures" | "whatsapp-failures" | "outbox";

export function AdminGovernancePanel() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<GovernanceTab>("audit");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant={tab === "audit" ? "default" : "outline"} onClick={() => setTab("audit")}>
          {t("admin.governanceTabAudit", "Audit trail")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "integration-failures" ? "default" : "outline"}
          onClick={() => setTab("integration-failures")}
        >
          {t("admin.governanceTabFailures", "Failing operations")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "whatsapp-failures" ? "default" : "outline"}
          onClick={() => setTab("whatsapp-failures")}
        >
          {t("messaging.governanceTab", "WhatsApp delivery")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={tab === "outbox" ? "default" : "outline"}
          onClick={() => setTab("outbox")}
        >
          {t("admin.governanceTabOutbox", "Outbox")}
        </Button>
      </div>

      {tab === "integration-failures" ? <AdminGovernanceIntegrationFailures /> : null}
      {tab === "whatsapp-failures" ? <AdminGovernanceWhatsappFailures /> : null}
      {tab === "outbox" ? <AdminGovernanceOutbox /> : null}

      {tab === "audit" ? <AdminGovernanceAudit /> : null}
    </div>
  );
}
