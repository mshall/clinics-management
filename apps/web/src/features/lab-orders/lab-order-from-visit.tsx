import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Feature } from "@/features/flags/feature";
import { LabOrderComposer } from "./lab-order-composer";
import "./lab-orders-i18n";

/** Telemedicine: order lab tests from a video visit. The server takes the patient, clinic and encounter from the visit and applies the same checks as in person. */
export function LabOrderFromVisit({ appointmentId, clinicId, patientId }: { appointmentId: string; clinicId: string; patientId: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Feature flag="clinic.lab_order_handoff">
      <div className="space-y-3 rounded-md border border-border p-3" data-testid="lab-visit-section">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">{t("labOrders.visit.title")}</span>
          <Button type="button" size="sm" variant="outline" data-testid="lab-visit-toggle" onClick={() => setOpen((v) => !v)}>{open ? t("labOrders.visit.close") : t("labOrders.visit.open")}</Button>
        </div>
        {open ? (
          <>
            <p className="text-xs text-muted-foreground">{t("labOrders.visit.note")}</p>
            <LabOrderComposer clinicId={clinicId} patientId={patientId} appointmentId={appointmentId} onDone={() => setOpen(false)} />
          </>
        ) : null}
      </div>
    </Feature>
  );
}
