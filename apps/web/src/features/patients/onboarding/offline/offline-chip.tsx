import { CloudOff, RefreshCw, TriangleAlert, UploadCloud } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { OfflineDraftsDialog } from "./offline-drafts-dialog";
import { useOfflineDrafts } from "./offline-store";
import "../onboarding-i18n";

/** The sync state chip (offline / pending N / syncing / conflict). Hidden when the flag is off or nothing needs saying. */
export function OfflineChip({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const o = useOfflineDrafts(enabled);
  const [open, setOpen] = useState(false);
  const c = o.chip;
  if (c.kind === "hidden") return null;
  const label = c.kind === "offline" ? (c.pending > 0 ? t("ob.offline.chip.offlinePending", { count: c.pending }) : t("ob.offline.chip.offline")) : c.kind === "syncing" ? t("ob.offline.chip.syncing") : c.kind === "conflict" ? t("ob.offline.chip.conflict", { count: c.count }) : t("ob.offline.chip.pending", { count: c.count });
  const Icon = c.kind === "offline" ? CloudOff : c.kind === "syncing" ? RefreshCw : c.kind === "conflict" ? TriangleAlert : UploadCloud;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium", c.kind === "conflict" ? "border-destructive text-destructive" : "border-border text-foreground")}
        data-testid="offline-chip"
        data-state={c.kind}
        aria-live="polite"
      >
        <Icon className={cn("size-4", c.kind === "syncing" && "animate-spin")} aria-hidden />
        {label}
      </button>
      <OfflineDraftsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
