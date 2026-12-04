import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const BODY_REGIONS = ["HEAD", "NECK", "SHOULDER", "UPPER_ARM", "ELBOW", "FOREARM", "WRIST_HAND", "UPPER_BACK", "LOWER_BACK", "CHEST", "ABDOMEN", "HIP", "BUTTOCK", "THIGH", "KNEE", "LOWER_LEG", "ANKLE_FOOT"] as const;
const KINDS = ["PAIN", "RADIATING", "NUMBNESS", "STIFFNESS"] as const;
export type BodyMark = { region: string; side: "LEFT" | "RIGHT" | "CENTRE"; view: "FRONT" | "BACK"; kind: string; intensity: number };

/** Approximate figure positions (front view, viewer's left = patient's right) for the visual; the list is the source of truth. */
const POS: Record<string, [number, number]> = { HEAD: [50, 8], NECK: [50, 16], SHOULDER: [32, 22], UPPER_ARM: [26, 32], ELBOW: [24, 40], FOREARM: [22, 47], WRIST_HAND: [20, 55], UPPER_BACK: [50, 26], CHEST: [50, 26], LOWER_BACK: [50, 40], ABDOMEN: [50, 40], HIP: [40, 50], BUTTOCK: [42, 52], THIGH: [42, 62], KNEE: [42, 72], LOWER_LEG: [42, 82], ANKLE_FOOT: [42, 93] };
const KIND_SHAPE: Record<string, string> = { PAIN: "●", RADIATING: "≈", NUMBNESS: "○", STIFFNESS: "■" };

/**
 * T04 — body chart (pain map). Keyboard-first: marks are added from labelled selects and listed as text; the figure is a visual aid with a shape per kind
 * (never colour-only) and a text label. Front and back views.
 */
export function BodyChart({ value, onChange, readOnly }: { value: BodyMark[]; onChange?: (v: BodyMark[]) => void; readOnly?: boolean }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<BodyMark>({ region: "LOWER_BACK", side: "CENTRE", view: "BACK", kind: "PAIN", intensity: 5 });
  const x = (m: BodyMark) => {
    const [px] = POS[m.region] ?? [50, 50];
    if (m.side === "CENTRE") return 50;
    const left = px < 50 ? px : 100 - px;
    // front view: patient's right is on the viewer's left; back view: as seen from behind
    const patientRightOnLeft = m.view === "FRONT";
    return m.side === "RIGHT" === patientRightOnLeft ? left : 100 - left;
  };
  const sel = "min-h-11 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm";
  return (
    <div className="space-y-3" data-testid="body-chart">
      <div className="grid grid-cols-2 gap-3">
        {(["FRONT", "BACK"] as const).map((view) => (
          <figure key={view} className="rounded-md border p-2">
            <svg viewBox="0 0 100 100" className="mx-auto h-56" role="img" aria-label={t(`physio.body.view.${view}`)}>
              <circle cx={50} cy={8} r={6} className="fill-muted stroke-border" />
              <rect x={38} y={16} width={24} height={34} rx={6} className="fill-muted stroke-border" />
              <rect x={20} y={18} width={10} height={38} rx={4} className="fill-muted stroke-border" />
              <rect x={70} y={18} width={10} height={38} rx={4} className="fill-muted stroke-border" />
              <rect x={38} y={50} width={10} height={46} rx={4} className="fill-muted stroke-border" />
              <rect x={52} y={50} width={10} height={46} rx={4} className="fill-muted stroke-border" />
              {value.filter((m) => m.view === view).map((m, i) => (
                <text key={i} x={x(m)} y={(POS[m.region] ?? [50, 50])[1]! + 2} textAnchor="middle" className="fill-primary text-[8px] font-bold">
                  {KIND_SHAPE[m.kind]}
                </text>
              ))}
            </svg>
            <figcaption className="text-center text-xs text-muted-foreground">{t(`physio.body.view.${view}`)}</figcaption>
          </figure>
        ))}
      </div>
      <ul className="space-y-1 text-sm" aria-label={t("physio.body.marks")}>
        {value.map((m, i) => (
          <li key={i} className="flex items-center gap-2">
            <span aria-hidden>{KIND_SHAPE[m.kind]}</span>
            <span>{t(`physio.body.kind.${m.kind}`)} · {t(`physio.body.region.${m.region}`)} · {t(`physio.body.side.${m.side}`)} · {t(`physio.body.view.${m.view}`)} · {m.intensity}/10</span>
            {!readOnly ? <Button size="sm" variant="ghost" className="min-h-10" onClick={() => onChange?.(value.filter((_, j) => j !== i))} aria-label={t("physio.body.remove")}>×</Button> : null}
          </li>
        ))}
      </ul>
      {!readOnly ? (
        <div className="grid gap-2 sm:grid-cols-5" role="group" aria-label={t("physio.body.addMark")}>
          <label className="text-xs">{t("physio.body.regionLabel")}<select className={sel} value={draft.region} onChange={(e) => setDraft({ ...draft, region: e.target.value })}>{BODY_REGIONS.map((r) => <option key={r} value={r}>{t(`physio.body.region.${r}`)}</option>)}</select></label>
          <label className="text-xs">{t("physio.body.sideLabel")}<select className={sel} value={draft.side} onChange={(e) => setDraft({ ...draft, side: e.target.value as BodyMark["side"] })}>{(["LEFT", "RIGHT", "CENTRE"] as const).map((s) => <option key={s} value={s}>{t(`physio.body.side.${s}`)}</option>)}</select></label>
          <label className="text-xs">{t("physio.body.viewLabel")}<select className={sel} value={draft.view} onChange={(e) => setDraft({ ...draft, view: e.target.value as BodyMark["view"] })}>{(["FRONT", "BACK"] as const).map((s) => <option key={s} value={s}>{t(`physio.body.view.${s}`)}</option>)}</select></label>
          <label className="text-xs">{t("physio.body.kindLabel")}<select className={sel} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{t(`physio.body.kind.${k}`)}</option>)}</select></label>
          <label className="text-xs">{t("physio.body.intensity")}<Input type="number" min={0} max={10} value={draft.intensity} onChange={(e) => setDraft({ ...draft, intensity: Math.max(0, Math.min(10, Number(e.target.value))) })} /></label>
          <Button type="button" variant="outline" className="min-h-11 sm:col-span-5" onClick={() => onChange?.([...value, draft])}>{t("physio.body.addMark")}</Button>
        </div>
      ) : null}
    </div>
  );
}
