import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Shared clinical instrument form (wave 2): nursing assessments (N01), physiotherapy outcome measures (T02) and the patient's self-completion page use the same
 * component. Item text comes from the API in both languages (the instrument registry); this file only adds generic UI labels. Keyboard and screen-reader
 * friendly: every option is a native radio, every number a labelled input; no colour-only meaning.
 */
export type Lang = { en: string; ar: string };
export type InstrumentItem =
  | { id: string; kind: "choice"; label: Lang; options: { value: string; points: number; label: Lang }[] }
  | { id: string; kind: "number"; label: Lang; min: number; max: number; integer: boolean; optional?: boolean }
  | { id: string; kind: "activities"; label: Lang; min: number; max: number; scaleMin: number; scaleMax: number };
export type InstrumentView = { code: string; version: number; domain: string; name: Lang; licence: "PUBLIC" | "NEEDS_LICENCE"; usable: boolean; selfCompletable: boolean; higherIsBetter: boolean; minScore: number; maxScore: number; items: InstrumentItem[] };
export type Answers = Record<string, string | number | { name: string; rating: number }[]>;

export const pick = (l: Lang | null | undefined, lang: string) => (l ? (lang.startsWith("ar") ? l.ar : l.en) : "");

/** True when every required item has a valid answer (mirrors the API's strict validation). */
export function answersComplete(inst: InstrumentView, a: Answers): boolean {
  return inst.items.every((it) => {
    const v = a[it.id];
    if (it.kind === "choice") return typeof v === "string" && it.options.some((o) => o.value === v);
    if (it.kind === "number") return (it.optional && v === undefined) || (typeof v === "number" && v >= it.min && v <= it.max && (!it.integer || Number.isInteger(v)));
    return Array.isArray(v) && v.length >= it.min && v.length <= it.max && v.every((x) => x.name.trim() && Number.isInteger(x.rating) && x.rating >= it.scaleMin && x.rating <= it.scaleMax);
  });
}

export function InstrumentForm({ inst, onSubmit, submitting, submitLabel, idPrefix = "inst" }: { inst: InstrumentView; onSubmit: (answers: Answers) => void; submitting?: boolean; submitLabel?: string; idPrefix?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [a, setA] = useState<Answers>(() => Object.fromEntries(inst.items.filter((i) => i.kind === "activities").map((i) => [i.id, [{ name: "", rating: 5 }]])));
  const ok = answersComplete(inst, a);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(a);
      }}
      data-testid={`${idPrefix}-form`}
    >
      {inst.items.map((it) => (
        <fieldset key={it.id} className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">{pick(it.label, lang)}</legend>
          {it.kind === "choice" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {it.options.map((o) => (
                <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary/10">
                  <input type="radio" name={`${idPrefix}-${it.id}`} value={o.value} checked={a[it.id] === o.value} onChange={() => setA({ ...a, [it.id]: o.value })} />
                  <span>{pick(o.label, lang)}</span>
                </label>
              ))}
            </div>
          ) : it.kind === "number" ? (
            <Input
              id={`${idPrefix}-${it.id}`}
              aria-label={pick(it.label, lang)}
              type="number"
              inputMode={it.integer ? "numeric" : "decimal"}
              min={it.min}
              max={it.max}
              step={it.integer ? 1 : "any"}
              value={typeof a[it.id] === "number" ? String(a[it.id]) : ""}
              onChange={(e) => setA({ ...a, [it.id]: e.target.value === "" ? (undefined as never) : Number(e.target.value) })}
            />
          ) : (
            <ActivitiesInput item={it} value={(a[it.id] as { name: string; rating: number }[]) ?? []} onChange={(v) => setA({ ...a, [it.id]: v })} idPrefix={`${idPrefix}-${it.id}`} />
          )}
        </fieldset>
      ))}
      <Button type="submit" disabled={!ok || submitting} className="min-h-11 w-full sm:w-auto">
        {submitLabel ?? t("wc.instrument.submit")}
      </Button>
    </form>
  );
}

function ActivitiesInput({ item, value, onChange, idPrefix }: { item: Extract<InstrumentItem, { kind: "activities" }>; value: { name: string; rating: number }[]; onChange: (v: { name: string; rating: number }[]) => void; idPrefix: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {value.map((row, i) => (
        <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
          <label className="text-xs" htmlFor={`${idPrefix}-n${i}`}>
            {t("wc.instrument.activity", { n: i + 1 })}
            <Input id={`${idPrefix}-n${i}`} value={row.name} maxLength={120} onChange={(e) => onChange(value.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))} />
          </label>
          <label className="text-xs" htmlFor={`${idPrefix}-r${i}`}>
            {t("wc.instrument.rating", { min: item.scaleMin, max: item.scaleMax })}
            <Input id={`${idPrefix}-r${i}`} type="number" inputMode="numeric" min={item.scaleMin} max={item.scaleMax} value={row.rating} onChange={(e) => onChange(value.map((r, j) => (j === i ? { ...r, rating: Number(e.target.value) } : r)))} />
          </label>
          <Button type="button" variant="ghost" className="min-h-11" disabled={value.length <= item.min} onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={t("wc.instrument.removeActivity", { n: i + 1 })}>
            ×
          </Button>
        </div>
      ))}
      {value.length < item.max ? (
        <Button type="button" variant="outline" className="min-h-11" onClick={() => onChange([...value, { name: "", rating: 5 }])}>
          {t("wc.instrument.addActivity")}
        </Button>
      ) : null}
    </div>
  );
}
