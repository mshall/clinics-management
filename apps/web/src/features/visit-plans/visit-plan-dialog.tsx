import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, Home, Building2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/http";
import { AddressFields, ErrorBlock, Field, GateNotice, LoadingBlock, PatientPicker, selectClass, type PatientLite } from "@/features/nurse/nurse-shared";
import { addressPayload, emptyAddress, errorBody, errorCode, isGateError, todayIso, useServiceName, type AddressDraft, type AppointmentTypeRow } from "@/features/nurse/nurse-shared-utils";
import { blockReason, needsPerWeek, PLAN_CHOICES, selectionFrom, toSpec, weeksOf, type Availability, type PlanChoice } from "./visit-plan-logic";

export type ClinicianOption = { id: string; name: string };
const WEEKDAYS = [6, 7, 1, 2, 3, 4, 5]; // Saturday first (Egypt)

/**
 * Book a visit plan for a nurse (home) or a physiotherapist (clinic or home): one visit, 1-3 weeks, a monthly subscription or a number of sessions.
 * The times come only from the clinician's calendar; the suggested times are pre-selected and the person can change any of them.
 */
export function VisitPlanDialog({ clinicId, clinicians, onClose, gateKey }: { clinicId: string; clinicians: ClinicianOption[]; onClose: () => void; gateKey: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const name = useServiceName();
  const services = useQuery({
    queryKey: ["visit-plans", "services"],
    queryFn: async () => {
      const rows = await apiGet<AppointmentTypeRow[] | { items: AppointmentTypeRow[] }>("/api/v1/scheduling/appointment-types");
      return (Array.isArray(rows) ? rows : rows.items).filter((r) => r.isActive && (r.serviceLocation === "HOME" || r.serviceLocation === "IN_CLINIC"));
    },
  });
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [typeId, setTypeId] = useState("");
  const [clinicianId, setClinicianId] = useState(clinicians.length === 1 ? clinicians[0]!.id : "");
  const [choice, setChoice] = useState<PlanChoice>("W1");
  const [perWeek, setPerWeek] = useState(3);
  const [sessions, setSessions] = useState(6);
  const [capSessions, setCapSessions] = useState(true);
  const [startDate, setStartDate] = useState(todayIso(1));
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [timeOfDay, setTimeOfDay] = useState("");
  const [address, setAddress] = useState<AddressDraft>(emptyAddress);
  const [confirmed, setConfirmed] = useState(false);
  const [autoRenew, setAutoRenew] = useState(true);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());

  const service = services.data?.find((s) => s.id === typeId);
  const home = service?.serviceLocation === "HOME";
  const spec = toSpec({ choice, startDate, perWeek, sessions, capSessions, weekdays, timeOfDay });
  const target = { clinicId, clinicianId, typeId };

  const load = useMutation({
    mutationFn: () => apiPost<Availability>("/api/v1/visit-plans/availability", { ...target, plan: spec }),
    onSuccess: (a) => { setAvail(a); setPicked(selectionFrom(a, a.suggestion)); },
  });
  const reset = () => { setAvail(null); setPicked(new Map()); };
  const book = useMutation({
    mutationFn: () => apiPost<{ id: string; visitsTotal: number }>("/api/v1/visit-plans", { ...target, patientId: patient!.id, plan: spec, starts: [...picked.values()].sort(), ...(home ? { visitAddress: addressPayload(address), addressConfirmed: confirmed } : {}), ...(choice === "MONTHLY" ? { autoRenew } : {}) }),
    onSuccess: (p) => {
      toast.success(t("visitPlans.booked", { count: p.visitsTotal }));
      void qc.invalidateQueries({ queryKey: ["nurse", "care-plans"] });
      void qc.invalidateQueries({ queryKey: ["visit-plans"] });
      onClose();
    },
    onError: (e) => {
      if (errorCode(e) === "PLAN_TIMES_TAKEN") {
        const taken = new Set(errorBody<{ taken?: string[] }>(e)?.taken ?? []);
        toast.warning(t("visitPlans.taken", { count: taken.size }));
        setPicked((m) => new Map([...m].filter(([, s]) => !taken.has(s))));
        load.mutate();
      }
    },
  });

  const fmtTime = useMemo(() => new Intl.DateTimeFormat(i18n.language.startsWith("ar") ? "ar-EG-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: avail?.timezone ?? "Africa/Cairo" }), [i18n.language, avail?.timezone]);
  const fmtDay = useMemo(() => new Intl.DateTimeFormat(i18n.language.startsWith("ar") ? "ar-EG-u-nu-latn" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }), [i18n.language]);
  const wdName = (d: number) => new Intl.DateTimeFormat(i18n.language.startsWith("ar") ? "ar-EG" : "en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, d))); // 1 Jan 2024 was a Monday

  const ready = Boolean(patient && typeId && clinicianId && startDate);
  const wanted = avail?.plan.visitsWanted ?? 0;
  const canBook = Boolean(avail && picked.size === wanted && (!home || (address.district.trim() && address.line1.trim() && confirmed)));
  const toggle = (date: string, start: string) => setPicked((m) => {
    const n = new Map(m);
    if (n.get(date) === start) n.delete(date);
    else if (n.has(date)) n.set(date, start); // another time on a day already chosen
    else if (avail && !blockReason(avail, m, date)) n.set(date, start);
    return n;
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl" data-testid="visit-plan-dialog">
        <DialogHeader><DialogTitle>{t("visitPlans.new")}</DialogTitle></DialogHeader>
        <div className="space-y-5">
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><PatientPicker value={patient} onChange={setPatient} id="vp-patient" /></div>
            <Field label={t("visitPlans.service")} htmlFor="vp-service">
              <select id="vp-service" className={selectClass} value={typeId} onChange={(e) => { setTypeId(e.target.value); reset(); }}>
                <option value="">{t("nurse.common.choose")}</option>
                {services.data?.map((s) => <option key={s.id} value={s.id}>{name(s)} · {s.serviceLocation === "HOME" ? t("visitPlans.atHome") : t("visitPlans.atClinic")}</option>)}
              </select>
            </Field>
            <Field label={t("visitPlans.clinician")} htmlFor="vp-clinician">
              <select id="vp-clinician" className={selectClass} value={clinicianId} onChange={(e) => { setClinicianId(e.target.value); reset(); }}>
                <option value="">{t("nurse.common.choose")}</option>
                {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </section>

          <section className="space-y-3" aria-labelledby="vp-plan-h">
            <h3 id="vp-plan-h" className="text-sm font-semibold">{t("visitPlans.planTitle")}</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-labelledby="vp-plan-h">
              {PLAN_CHOICES.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={choice === c} onClick={() => { setChoice(c); reset(); }}
                  className={`min-h-12 rounded-lg border px-3 py-2 text-start text-sm transition-colors ${choice === c ? "border-primary bg-primary/10 font-semibold text-primary" : "border-input bg-card hover:bg-muted"}`}>
                  <span className="block">{t(`visitPlans.choice.${c}`)}</span>
                  <span className="block text-xs font-normal text-muted-foreground">{t(`visitPlans.choiceHint.${c}`)}</span>
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("visitPlans.startDate")} htmlFor="vp-start"><Input id="vp-start" type="date" className="min-h-11" value={startDate} min={todayIso()} onChange={(e) => { setStartDate(e.target.value); reset(); }} /></Field>
              {needsPerWeek(choice) || (choice === "SESSIONS" && capSessions) ? (
                <Field label={t("visitPlans.perWeek")} htmlFor="vp-perweek">
                  <select id="vp-perweek" className={selectClass} value={perWeek} onChange={(e) => { setPerWeek(Number(e.target.value)); reset(); }}>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{t("visitPlans.perWeekN", { count: n })}</option>)}
                  </select>
                </Field>
              ) : null}
              {choice === "SESSIONS" ? (
                <Field label={t("visitPlans.sessions")} htmlFor="vp-sessions"><Input id="vp-sessions" type="number" min={1} max={60} className="min-h-11" value={sessions} onChange={(e) => { setSessions(Math.max(1, Math.min(60, Number(e.target.value) || 1))); reset(); }} /></Field>
              ) : null}
            </div>
            {choice === "SESSIONS" ? (
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={capSessions} onChange={(e) => { setCapSessions(e.target.checked); reset(); }} /> {t("visitPlans.capSessions")}</label>
            ) : null}
            {choice !== "ONE_TIME" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm text-muted-foreground">{t("visitPlans.preferredDays")}</legend>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((d) => (
                    <button key={d} type="button" aria-pressed={weekdays.includes(d)} onClick={() => { setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d])); reset(); }}
                      className={`min-h-11 min-w-14 rounded-full border px-3 text-sm ${weekdays.includes(d) ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-muted"}`}>{wdName(d)}</button>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("visitPlans.preferredTime")} htmlFor="vp-time" hint={t("visitPlans.preferredTimeHint")}><Input id="vp-time" type="time" className="min-h-11" value={timeOfDay} onChange={(e) => { setTimeOfDay(e.target.value); reset(); }} /></Field>
            </div>
            <Button type="button" className="min-h-11" disabled={!ready || load.isPending} onClick={() => load.mutate()} data-testid="visit-plan-availability"><CalendarDays className="size-4" aria-hidden /> {t("visitPlans.showTimes")}</Button>
            {load.isPending ? <LoadingBlock /> : null}
            {load.isError ? (isGateError(load.error) ? <GateNotice feature={gateKey} /> : <ErrorBlock error={load.error} />) : null}
          </section>

          {avail ? (
            <section className="space-y-3" aria-labelledby="vp-times-h">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="vp-times-h" className="flex items-center gap-2 text-sm font-semibold">{avail.location === "HOME" ? <Home className="size-4" aria-hidden /> : <Building2 className="size-4" aria-hidden />}{t("visitPlans.chooseTimes")}</h3>
                <span className={`rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${picked.size === wanted ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted"}`} aria-live="polite">{t("visitPlans.chosen", { n: picked.size, total: wanted })}</span>
              </div>
              {avail.shortfall > 0 ? <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="status">{t("visitPlans.shortfall", { count: avail.shortfall })}</p> : null}
              {avail.plan.perWeek ? <p className="text-sm text-muted-foreground">{t("visitPlans.weekRule", { count: avail.plan.perWeek })}</p> : null}
              {weeksOf(avail).map((w) => (
                <div key={w.index} className="space-y-2">
                  {weeksOf(avail).length > 1 ? <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("visitPlans.weekN", { n: w.index + 1 })}</p> : null}
                  <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {w.days.map((d) => {
                      const chosen = picked.get(d.date);
                      const reason = avail ? blockReason(avail, picked, d.date) : null;
                      const label = fmtDay.format(new Date(`${d.date}T00:00:00Z`));
                      return (
                        <li key={d.date} className={`rounded-lg border p-2 ${chosen ? "border-primary bg-primary/5" : "bg-card"}`}>
                          <p className="mb-1 flex items-center justify-between text-sm font-medium"><span>{label}</span>{chosen ? <Check className="size-4 text-primary" aria-label={t("visitPlans.dayChosen")} /> : null}</p>
                          {d.slots.length === 0 ? <p className="text-xs text-muted-foreground">{t("visitPlans.full")}</p> : (
                            <div className="flex flex-wrap gap-1.5">
                              {d.slots.map((s) => {
                                const on = chosen === s.startsAt;
                                const disabled = !on && !chosen && reason !== null;
                                return (
                                  <button key={s.startsAt} type="button" aria-pressed={on} disabled={disabled} onClick={() => toggle(d.date, s.startsAt)}
                                    aria-label={`${label} ${fmtTime.format(new Date(s.startsAt))}`}
                                    className={`min-h-10 rounded-md border px-2.5 text-sm tabular-nums ${on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:bg-muted"} disabled:cursor-not-allowed disabled:opacity-40`}>
                                    {fmtTime.format(new Date(s.startsAt))}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              {home ? (
                <div className="space-y-3">
                  <AddressFields value={address} onChange={setAddress} idPrefix="vp-addr" />
                  <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> {t("nurse.carePlans.addressConfirmed")}</label>
                </div>
              ) : null}
              {choice === "MONTHLY" ? (
                <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)} /> <span>{t("visitPlans.autoRenew")}</span></label>
              ) : null}
              {book.isError && errorCode(book.error) !== "PLAN_TIMES_TAKEN" ? (isGateError(book.error) ? <GateNotice feature={gateKey} /> : <ErrorBlock error={book.error} />) : null}
            </section>
          ) : null}

          <div className="sticky bottom-0 -mx-6 flex justify-end gap-2 border-t bg-background px-6 py-3">
            <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>{t("nurse.common.cancel")}</Button>
            <Button type="button" className="min-h-11" disabled={!canBook || book.isPending} onClick={() => book.mutate()} data-testid="visit-plan-book">{t("visitPlans.book", { count: wanted })}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
