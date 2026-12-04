import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost } from "@/lib/http";
import { Field, selectClass, StatusPill } from "./nurse-shared";
import { fmtDateTime, isGateError, useErrorText } from "./nurse-shared-utils";

const FIELDS = ["assessment", "intervention", "evaluation", "freeText", "medicationFreeText"] as const;
const VITALS = ["systolic", "diastolic", "pulse", "temperatureC", "spo2", "respiratoryRate", "glucoseMgDl", "painScore"] as const;
type Change = { field: string; before: unknown; after: unknown; vitalsId?: string };
type History = {
  status: string;
  original: { fields: Record<string, unknown>; vitals: Record<string, Record<string, number | null>> };
  current: { fields: Record<string, unknown>; vitals: Record<string, Record<string, number | null>> };
  amendments: { id: string; version: number; reason: string; authorId: string; createdAt: string; changes: Change[] }[];
};
const show = (v: unknown) => (v == null || v === "" ? "—" : typeof v === "string" || typeof v === "number" ? String(v) : JSON.stringify(v));

/** N06 — amendments to a signed visit record: the original stays visible; each amendment is numbered, dated, signed by its author, with a reason. */
export function AmendmentsPanel({ appointmentId }: { appointmentId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const key = ["nurse", "amendments", appointmentId];
  const h = useQuery({ queryKey: key, queryFn: () => apiGet<History>(`/api/v1/nurse/visits/${appointmentId}/record/amendments`), retry: false });
  const [field, setField] = useState<string>("assessment");
  const [vitalsId, setVitalsId] = useState("");
  const [after, setAfter] = useState("");
  const [reason, setReason] = useState("");
  const isVital = (VITALS as readonly string[]).includes(field);
  const amend = useMutation({
    mutationFn: () =>
      apiPost<{ version: number; escalationRequired: boolean }>(`/api/v1/nurse/visits/${appointmentId}/record/amendments`, isVital ? { reason, vitals: [{ vitalsId, field, after: after === "" ? null : Number(after) }] } : { reason, changes: [{ field, after }] }),
    onSuccess: (r) => {
      toast.success(t("nurse.wc.amend.saved", { v: r.version }));
      if (r.escalationRequired) toast.warning(t("nurse.wc.amend.criticalAfter"));
      setAfter("");
      setReason("");
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["nurse", "visit-record", appointmentId] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  if (h.error && isGateError(h.error)) return null;
  if (!h.data || h.data.status !== "SIGNED") return null;
  const vitalIds = Object.keys(h.data.current.vitals);
  return (
    <Card data-testid="nurse-amendments">
      <CardHeader>
        <CardTitle className="text-base">{t("nurse.wc.amend.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {h.data.amendments.length ? (
          <ol className="space-y-2">
            {h.data.amendments.map((a) => (
              <li key={a.id} className="rounded-md border p-3 text-sm">
                <p className="font-medium">
                  <StatusPill tone="muted">{t("nurse.wc.amend.version", { v: a.version })}</StatusPill> {fmtDateTime(a.createdAt)}
                </p>
                <p className="text-muted-foreground">{t("nurse.wc.amend.reason")}: {a.reason}</p>
                <ul>
                  {a.changes.map((c, i) => (
                    <li key={i}>
                      {t(c.vitalsId ? `nurse.vitals.keys.${c.field}` : `nurse.wc.amend.fields.${c.field}`)}: <del>{show(c.before)}</del> → <ins className="no-underline font-medium">{show(c.after)}</ins>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">{t("nurse.wc.amend.none")}</p>
        )}
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            amend.mutate();
          }}
        >
          <Field label={t("nurse.wc.amend.field")} htmlFor="am-field">
            <select id="am-field" className={selectClass} value={field} onChange={(e) => { setField(e.target.value); setAfter(""); }}>
              {FIELDS.map((f) => <option key={f} value={f}>{t(`nurse.wc.amend.fields.${f}`)}</option>)}
              {vitalIds.length ? VITALS.map((v) => <option key={v} value={v}>{t(`nurse.vitals.keys.${v}`)}</option>) : null}
            </select>
          </Field>
          {isVital ? (
            <Field label={t("nurse.wc.amend.reading")} htmlFor="am-vid">
              <select id="am-vid" className={selectClass} value={vitalsId} onChange={(e) => setVitalsId(e.target.value)}>
                <option value="">—</option>
                {vitalIds.map((id, i) => <option key={id} value={id}>{t("nurse.wc.amend.readingN", { n: i + 1, v: show(h.data!.current.vitals[id]![field]) })}</option>)}
              </select>
            </Field>
          ) : null}
          <div className="md:col-span-2">
            <Field label={t("nurse.wc.amend.after")} htmlFor="am-after" hint={isVital ? undefined : t("nurse.wc.amend.currentIs", { v: show(h.data.current.fields[field]) })}>
              {isVital ? <Input id="am-after" type="number" inputMode="decimal" value={after} onChange={(e) => setAfter(e.target.value)} /> : <Textarea id="am-after" value={after} onChange={(e) => setAfter(e.target.value)} />}
            </Field>
          </div>
          <div className="md:col-span-2">
            <Field label={t("nurse.wc.amend.reason")} htmlFor="am-reason">
              <Input id="am-reason" required minLength={5} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" className="min-h-11" disabled={reason.trim().length < 5 || (isVital && !vitalsId) || amend.isPending}>
            {t("nurse.wc.amend.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
