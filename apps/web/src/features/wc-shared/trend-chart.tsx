import { useTranslation } from "react-i18next";

/**
 * Small accessible trend chart (wave 2 shared): wound area, assessment scores, outcome measures, adherence. An SVG line for sighted users plus the same data as
 * a visually-hidden table for screen readers; values and dates are always printed, never colour-only. Mirrors in RTL (time runs right to left in Arabic).
 */
export function TrendChart({ points, unit, label, min, max, testId }: { points: { at: string; value: number }[]; unit?: string; label: string; min?: number; max?: number; testId?: string }) {
  const { i18n } = useTranslation();
  const rtl = i18n.dir?.() === "rtl" || i18n.language.startsWith("ar");
  if (!points.length) return null;
  const W = 320, H = 120, P = 24;
  const lo = min ?? Math.min(...points.map((p) => p.value));
  const hi = max ?? Math.max(...points.map((p) => p.value));
  const span = hi - lo || 1;
  const xs = points.map((_, i) => (points.length === 1 ? W / 2 : P + (i * (W - 2 * P)) / (points.length - 1)));
  const x = (i: number) => (rtl ? W - xs[i]! : xs[i]!);
  const y = (v: number) => H - P - ((v - lo) / span) * (H - 2 * P);
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(i18n.language);
  return (
    <figure className="space-y-1" data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full max-w-md text-primary" role="img" aria-label={label}>
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} className="stroke-border" strokeWidth={1} />
        <polyline fill="none" stroke="currentColor" strokeWidth={2} points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(p.value)} r={3.5} fill="currentColor" />
            <text x={x(i)} y={y(p.value) - 8} textAnchor="middle" className="fill-foreground text-[10px]">
              {p.value}
            </text>
          </g>
        ))}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        {label}
        {unit ? ` (${unit})` : ""}: {fmt(points[0]!.at)} → {fmt(points.at(-1)!.at)}
      </figcaption>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{fmt(p.at)}</th>
              <td>
                {p.value}
                {unit ? ` ${unit}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
