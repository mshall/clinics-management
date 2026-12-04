import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost, apiPut, apiDelete } from "@/lib/http";
import { EmptyBlock, Field, LoadingBlock, PageShell, selectClass, StatusPill } from "../nurse/nurse-shared";
import { fmtDateTime, useClinics, useErrorText } from "../nurse/nurse-shared-utils";

/** CM03 (clinic.branch_hours_v2): weekday hours per branch and the holiday / closure / special-hours calendar. Saving never cancels a booking. */
type Row = { weekday: number; opensAt: string; closesAt: string; closed: boolean; set: boolean };
type Exception = { id: string; clinicId: string | null; startDate: string; endDate: string; kind: "CLOSED" | "SPECIAL_HOURS"; opensAt: string | null; closesAt: string | null; label: string };
type Hours = { hours: { weekday: number; opensAt: string; closesAt: string; closed: boolean }[]; exceptions: Exception[]; legacyHours: { openingTime: string; closingTime: string } };
const BASE = "/api/v1/scheduling/branch-hours";

export function BranchHoursPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const clinics = useClinics();
  const [clinicId, setClinicId] = useState("");
  useEffect(() => { if (!clinicId && clinics.data?.[0]) setClinicId(clinics.data[0].id); }, [clinics.data, clinicId]);
  const q = useQuery({ queryKey: ["branch-hours", clinicId], queryFn: () => apiGet<Hours>(`${BASE}/${clinicId}`), enabled: Boolean(clinicId) });
  const conflicts = useQuery({ queryKey: ["branch-hours", clinicId, "conflicts"], queryFn: () => apiGet<{ items: { appointmentId: string; startsAt: string }[] }>(`${BASE}/${clinicId}/conflicts`), enabled: Boolean(clinicId) });
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (!q.data) return;
    setRows([1, 2, 3, 4, 5, 6, 7].map((wd) => { const r = q.data!.hours.find((h) => h.weekday === wd); return r ? { ...r, set: true } : { weekday: wd, opensAt: q.data!.legacyHours.openingTime, closesAt: q.data!.legacyHours.closingTime, closed: false, set: false }; }));
  }, [q.data]);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["branch-hours", clinicId] });
  const save = useMutation({ mutationFn: () => apiPut(`${BASE}/${clinicId}/hours`, { rows: rows.filter((r) => r.set).map((r) => ({ weekday: r.weekday, opensAt: r.opensAt, closesAt: r.closesAt, closed: r.closed })) }), onSuccess: () => { toast.success(t("branchHours.saved")); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const [ex, setEx] = useState({ startDate: "", endDate: "", kind: "CLOSED", opensAt: "10:00", closesAt: "15:00", label: "", allBranches: false });
  const add = useMutation({ mutationFn: () => apiPost(`${BASE}/exceptions`, { clinicId: ex.allBranches ? null : clinicId, startDate: ex.startDate, endDate: ex.endDate || undefined, kind: ex.kind, ...(ex.kind === "SPECIAL_HOURS" ? { opensAt: ex.opensAt, closesAt: ex.closesAt } : {}), label: ex.label }), onSuccess: () => { toast.success(t("branchHours.exceptionAdded")); setEx({ ...ex, label: "", startDate: "", endDate: "" }); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const remove = useMutation({ mutationFn: (id: string) => apiDelete(`${BASE}/exceptions/${id}`), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });
  const setRow = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch, set: true } : r)));
  return (
    <PageShell title={t("branchHours.title")} subtitle={t("branchHours.subtitle")} testId="branch-hours-page">
      {(clinics.data?.length ?? 0) > 1 ? (
        <Field label={t("branchHours.branch")} htmlFor="bh-clinic">
          <select id="bh-clinic" className={selectClass} value={clinicId} onChange={(e) => setClinicId(e.target.value)}>{clinics.data!.map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select>
        </Field>
      ) : null}
      {q.isLoading ? <LoadingBlock /> : (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">{t("branchHours.weekly")}</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {rows.map((r, i) => (
                <div key={r.weekday} className="flex flex-wrap items-center gap-2 rounded-lg border p-2" data-testid="bh-row">
                  <span className="w-24 font-medium">{t(`branchHours.weekday.${r.weekday}`)}</span>
                  <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={r.set} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, set: e.target.checked } : x)))} />{t("branchHours.useHours")}</label>
                  {r.set ? (
                    <>
                      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={r.closed} onChange={(e) => setRow(i, { closed: e.target.checked })} />{t("branchHours.closed")}</label>
                      {!r.closed ? (
                        <>
                          <Input aria-label={t("branchHours.opens")} type="time" className="min-h-11 w-32" value={r.opensAt} onChange={(e) => setRow(i, { opensAt: e.target.value })} />
                          <Input aria-label={t("branchHours.closes")} type="time" className="min-h-11 w-32" value={r.closesAt} onChange={(e) => setRow(i, { closesAt: e.target.value })} />
                        </>
                      ) : null}
                    </>
                  ) : <span className="text-sm text-muted-foreground">{t("branchHours.notConstrained")}</span>}
                </div>
              ))}
              <Button type="button" className="min-h-11" disabled={save.isPending} onClick={() => save.mutate()}>{t("branchHours.save")}</Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">{t("branchHours.exceptions")}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field label={t("branchHours.from")} htmlFor="bh-from"><Input id="bh-from" type="date" className="min-h-11" value={ex.startDate} onChange={(e) => setEx({ ...ex, startDate: e.target.value })} /></Field>
                <Field label={t("branchHours.to")} htmlFor="bh-to"><Input id="bh-to" type="date" className="min-h-11" value={ex.endDate} onChange={(e) => setEx({ ...ex, endDate: e.target.value })} /></Field>
                <Field label={t("branchHours.kind")} htmlFor="bh-kind">
                  <select id="bh-kind" className={selectClass} value={ex.kind} onChange={(e) => setEx({ ...ex, kind: e.target.value })}><option value="CLOSED">{t("branchHours.kinds.CLOSED")}</option><option value="SPECIAL_HOURS">{t("branchHours.kinds.SPECIAL_HOURS")}</option></select>
                </Field>
                <Field label={t("branchHours.label")} htmlFor="bh-label"><Input id="bh-label" className="min-h-11" value={ex.label} onChange={(e) => setEx({ ...ex, label: e.target.value })} /></Field>
                {ex.kind === "SPECIAL_HOURS" ? (
                  <div className="flex gap-2">
                    <Input aria-label={t("branchHours.opens")} type="time" className="min-h-11" value={ex.opensAt} onChange={(e) => setEx({ ...ex, opensAt: e.target.value })} />
                    <Input aria-label={t("branchHours.closes")} type="time" className="min-h-11" value={ex.closesAt} onChange={(e) => setEx({ ...ex, closesAt: e.target.value })} />
                  </div>
                ) : null}
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={ex.allBranches} onChange={(e) => setEx({ ...ex, allBranches: e.target.checked })} />{t("branchHours.allBranches")}</label>
              </div>
              <Button type="button" variant="outline" className="min-h-11" disabled={!ex.startDate || !ex.label.trim() || add.isPending} onClick={() => add.mutate()}>{t("branchHours.addException")}</Button>
              {(q.data?.exceptions.length ?? 0) === 0 ? <EmptyBlock message={t("branchHours.noExceptions")} /> : (
                <ul className="space-y-2">
                  {q.data!.exceptions.map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 text-sm">
                      <span><StatusPill tone={x.kind === "CLOSED" ? "bad" : "warn"}>{t(`branchHours.kinds.${x.kind}`)}</StatusPill> <span className="ltr-nums">{x.startDate}{x.endDate !== x.startDate ? ` → ${x.endDate}` : ""}</span> · {x.label}{x.kind === "SPECIAL_HOURS" ? ` · ${x.opensAt}–${x.closesAt}` : ""}{x.clinicId ? "" : ` · ${t("branchHours.allBranches")}`}</span>
                      <Button type="button" variant="ghost" className="min-h-11" onClick={() => remove.mutate(x.id)}>{t("branchHours.remove")}</Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {(conflicts.data?.items.length ?? 0) > 0 ? (
            <Card>
              <CardHeader><CardTitle className="text-base">{t("branchHours.conflicts")}</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm" data-testid="bh-conflicts">
                <p className="text-muted-foreground">{t("branchHours.conflictsNote")}</p>
                {conflicts.data!.items.map((c) => <p key={c.appointmentId}>{fmtDateTime(c.startsAt)}</p>)}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </PageShell>
  );
}
