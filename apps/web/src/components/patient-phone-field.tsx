import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PatientPhoneConflictDialog } from "@/components/patient-phone-conflict-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePatientPhoneConflictQuery } from "@/lib/api-hooks";
import {
  MIN_PHONE_DIGITS,
  normalizePhoneDigits,
  phoneConflictMessage,
  type PatientPhoneConflictPatient,
} from "@/lib/patient-phone-conflict";
import { cn } from "@/lib/utils";
import { useSyncOnChange } from "@/lib/use-sync-on-change";

type PatientPhoneFieldProps = {
  value: string;
  onChange: (value: string) => void;
  excludePatientId?: string;
  enabled?: boolean;
  /** Conflict from parent (e.g. API error on submit) when live check has not caught up yet */
  externalConflict?: PatientPhoneConflictPatient | null;
  onConflictChange?: (conflict: PatientPhoneConflictPatient | null) => void;
  /** Booking / create flows: switch to the existing patient instead of creating a duplicate. */
  onUseExisting?: (patient: PatientPhoneConflictPatient) => void;
  useExistingLabel?: string;
  showLabel?: boolean;
  id?: string;
  /** Registration only: staff say this is a DIFFERENT person who shares the phone (household). Shows the action next to the conflict message. */
  onDifferentPerson?: () => void;
  /** True once staff confirmed a different person: the conflict is shown as a note instead of an error. */
  differentPersonConfirmed?: boolean;
};

export function PatientPhoneField({
  value,
  onChange,
  excludePatientId,
  enabled = true,
  externalConflict = null,
  onConflictChange,
  onUseExisting,
  useExistingLabel,
  showLabel = true,
  id,
  onDifferentPerson,
  differentPersonConfirmed = false,
}: PatientPhoneFieldProps) {
  const { t, i18n } = useTranslation();
  const debouncedPhone = useDebouncedValue(value.trim(), 400);
  const digits = normalizePhoneDigits(debouncedPhone);
  const { data, isFetching } = usePatientPhoneConflictQuery(debouncedPhone, excludePatientId, {
    enabled: enabled && digits.length >= MIN_PHONE_DIGITS,
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogPatientId, setDialogPatientId] = useState<string | null>(null);

  const queriedConflict = data?.conflict ? (data.patient ?? null) : null;
  const activeConflict = queriedConflict ?? externalConflict ?? null;

  useEffect(() => {
    onConflictChange?.(queriedConflict);
  }, [queriedConflict, onConflictChange]);

  const activeConflictId = activeConflict?.id;
  useSyncOnChange([activeConflictId, dialogPatientId], () => {
    if (!activeConflictId) {
      setDialogOpen(false);
      setDialogPatientId(null);
      return;
    }
    // Open once per conflicting patient id so typing does not spam the dialog.
    if (dialogPatientId !== activeConflictId) {
      setDialogPatientId(activeConflictId);
      setDialogOpen(true);
    }
  });

  const showConflict = Boolean(activeConflict) && !differentPersonConfirmed;

  return (
    <div className="space-y-2">
      {showLabel ? <Label required>{t("patients.phone")}</Label> : null}
      <Input
        id={id}
        className={cn(
          "ltr-nums",
          showConflict && "border-destructive ring-1 ring-destructive focus-visible:ring-destructive",
        )}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="tel"
        inputMode="tel"
        aria-invalid={showConflict}
        aria-describedby={showConflict ? "patient-phone-conflict" : undefined}
      />
      {showConflict && activeConflict ? (
        <p id="patient-phone-conflict" className="text-sm text-destructive">
          {phoneConflictMessage(activeConflict, t, i18n.language)}{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => setDialogOpen(true)}
          >
            {t("patients.phoneConflictViewDetails", "View details")}
          </button>
          {onDifferentPerson ? (
            <>
              {" "}
              <button
                type="button"
                className="font-medium underline underline-offset-2"
                onClick={onDifferentPerson}
                data-testid="phone-different-person"
              >
                {t("pid.sharedPhone.confirm", "Yes, a different person (shared phone)")}
              </button>
            </>
          ) : null}
        </p>
      ) : differentPersonConfirmed && activeConflict ? (
        <p className="text-xs text-muted-foreground" data-testid="phone-shared-confirmed">
          {t("pid.sharedPhone.confirmed", "Saved as a different person on a shared phone.")}
        </p>
      ) : isFetching && digits.length >= MIN_PHONE_DIGITS ? (
        <p className="text-xs text-muted-foreground">{t("patients.checkingPhone", "Checking phone number…")}</p>
      ) : null}

      <PatientPhoneConflictDialog
        open={dialogOpen && showConflict}
        patient={activeConflict}
        onOpenChange={setDialogOpen}
        onUseExisting={onUseExisting}
        useExistingLabel={useExistingLabel}
      />
    </div>
  );
}

function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return debounced;
}
