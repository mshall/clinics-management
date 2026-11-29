/**
 * L-P1-1 — trend view that compares like with like.
 * A value joins a trend series only when analyte, normalised unit AND method match exactly. Different unit (even in the same family,
 * e.g. mg/dL and g/L) or a different method never merge: they are listed as separate series, with a notice. No conversion is ever applied.
 */
export type TrendValue = {
  analyteKey: string;
  analyteName: string;
  valueNum: number | null;
  valueText?: string | null;
  unit: string | null;
  method: string | null;
  collectedAt: Date | null;
  releasedAt: Date | null;
  flag?: string | null;
  refLow?: number | null;
  refHigh?: number | null;
  performingLabId?: string | null;
  withdrawn?: boolean;
  reportId?: string;
};

const UNIT_FAMILIES: Record<string, string> = {
  "mg/dl": "mass_concentration", "g/dl": "mass_concentration", "g/l": "mass_concentration", "mg/l": "mass_concentration", "ug/dl": "mass_concentration", "ng/ml": "mass_concentration", "ng/dl": "mass_concentration", "pg/ml": "mass_concentration",
  "mmol/l": "molar_concentration", "umol/l": "molar_concentration", "nmol/l": "molar_concentration", "pmol/l": "molar_concentration", "meq/l": "molar_concentration",
  "iu/l": "enzyme_activity", "u/l": "enzyme_activity", "miu/l": "enzyme_activity", "uiu/ml": "enzyme_activity", "miu/ml": "enzyme_activity",
  "%": "fraction", "fl": "volume", "pg": "mass", "10^3/ul": "count_concentration", "10^9/l": "count_concentration", "10^6/ul": "count_concentration", "10^12/l": "count_concentration",
  "s": "time", "sec": "time", "ratio": "ratio", "mm/hr": "rate", "mm/h": "rate",
};

export function normUnit(unit: string | null | undefined): string | null {
  if (unit == null) return null;
  const u = unit.trim().toLowerCase().replace(/\s+/g, "").replace(/µ|μ/g, "u").replace(/×|x10\^?/g, "10^").replace(/\bl\b/g, "l");
  return u || null;
}

export function unitFamily(unit: string | null | undefined): string | null {
  const n = normUnit(unit);
  return n ? UNIT_FAMILIES[n] ?? null : null;
}

export function normMethod(method: string | null | undefined): string {
  const m = (method ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return m || "unspecified";
}

export function analyteKeyOf(t: { loincNum?: string | null; testCode?: string | null; analyteName: string }): string {
  if (t.loincNum?.trim()) return `loinc:${t.loincNum.trim()}`;
  if (t.testCode?.trim()) return `code:${t.testCode.trim().toLowerCase()}`;
  return `name:${t.analyteName.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim()}`;
}

export type TrendSeries = { key: string; analyteKey: string; analyteName: string; unit: string | null; unitFamily: string | null; method: string; points: TrendValue[]; comparable: true };
export type TrendResult = { series: TrendSeries[]; notComparable: boolean; notice: "MIXED_UNIT_OR_METHOD" | null };

/** Numeric, non-withdrawn values only. Series are ordered with the most points first; points ascend by collection (else release) time. */
export function buildTrend(values: TrendValue[]): TrendResult {
  const groups = new Map<string, TrendSeries>();
  for (const v of values) {
    if (v.withdrawn || v.valueNum == null || Number.isNaN(v.valueNum)) continue;
    const nu = normUnit(v.unit);
    const nm = normMethod(v.method);
    const key = `${v.analyteKey}|${nu ?? "none"}|${nm}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, analyteKey: v.analyteKey, analyteName: v.analyteName, unit: v.unit?.trim() || null, unitFamily: unitFamily(v.unit), method: nm, points: [], comparable: true };
      groups.set(key, g);
    }
    g.points.push(v);
  }
  const time = (v: TrendValue) => (v.collectedAt ?? v.releasedAt ?? new Date(0)).getTime();
  const series = [...groups.values()].map((g) => ({ ...g, points: [...g.points].sort((a, b) => time(a) - time(b)) })).sort((a, b) => b.points.length - a.points.length);
  const analytes = new Set(series.map((s) => s.analyteKey));
  const mixed = series.length > analytes.size;
  return { series, notComparable: mixed, notice: mixed ? "MIXED_UNIT_OR_METHOD" : null };
}
