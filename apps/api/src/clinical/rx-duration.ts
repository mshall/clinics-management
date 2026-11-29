/** "7 days", "2 weeks", "1 month" (EN/AR) to whole days; undefined when it does not parse. */
export function parseDurationDays(text: string | null | undefined): number | undefined {
  const m = /^\s*(\d{1,4})\s*(day|days|d|week|weeks|w|month|months|يوم|ايام|أيام|اسبوع|أسبوع|اسابيع|أسابيع|شهر)?\s*$/i.exec(text ?? "");
  if (!m) return undefined;
  const n = Number(m[1]);
  const u = (m[2] ?? "day").toLowerCase();
  const mult = /^(week|weeks|w|اسبوع|أسبوع|اسابيع|أسابيع)$/.test(u) ? 7 : /^(month|months|شهر)$/.test(u) ? 30 : 1;
  const days = n * mult;
  return days >= 1 && days <= 3650 ? days : undefined;
}
