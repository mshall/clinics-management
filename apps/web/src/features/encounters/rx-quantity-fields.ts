/**
 * eRx P1-7: quantity, unit and refills as entered by the doctor. Mirrors the API rules (AddEncounterMedicationDto):
 * quantity is a whole number 1..100000, unit up to 40 characters, refills a whole number 0..24. Empty means "not stated":
 * nothing is ever derived or defaulted here (the pharmacist confirms an unstated quantity).
 * Digits typed in Arabic-Indic or Persian form are accepted and normalised to Western digits (staff decision: Western digits 0-9 everywhere).
 */
export const RX_QTY_MAX = 100000;
export const RX_REFILLS_MAX = 24;
export const RX_UNIT_MAX = 40;

export type RxQuantityErrorCode = "QUANTITY_INVALID" | "REFILLS_INVALID" | "UNIT_TOO_LONG" | "UNIT_WITHOUT_QUANTITY";
export type RxQuantityInput = { quantity: string; quantityUnit: string; refills: string };
export type RxQuantityResult =
  | { ok: true; payload: { quantity?: number; quantityUnit?: string; refills?: number } }
  | { ok: false; errors: RxQuantityErrorCode[] };

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";

export function toWesternDigits(s: string): string {
  return s.replace(/[٠-٩۰-۹]/g, (c) => String(ARABIC_INDIC.includes(c) ? ARABIC_INDIC.indexOf(c) : PERSIAN.indexOf(c)));
}

const wholeNumber = (raw: string): number | null => {
  const s = toWesternDigits(raw).trim();
  if (!/^\d{1,6}$/.test(s)) return null;
  return Number(s);
};

export function parseRxQuantity(input: RxQuantityInput): RxQuantityResult {
  const errors: RxQuantityErrorCode[] = [];
  const payload: { quantity?: number; quantityUnit?: string; refills?: number } = {};
  const q = input.quantity.trim();
  if (q) {
    const n = wholeNumber(q);
    if (n === null || n < 1 || n > RX_QTY_MAX) errors.push("QUANTITY_INVALID");
    else payload.quantity = n;
  }
  const unit = input.quantityUnit.trim();
  if (unit.length > RX_UNIT_MAX) errors.push("UNIT_TOO_LONG");
  else if (unit && !q) errors.push("UNIT_WITHOUT_QUANTITY");
  else if (unit) payload.quantityUnit = unit;
  const r = input.refills.trim();
  if (r) {
    const n = wholeNumber(r);
    if (n === null || n > RX_REFILLS_MAX) errors.push("REFILLS_INVALID");
    else payload.refills = n;
  }
  return errors.length ? { ok: false, errors } : { ok: true, payload };
}

/** Text chips for a saved medication line; nothing is shown for a value the doctor did not enter. */
export function quantityChips(m: { quantity?: number | null; quantityUnit?: string | null; refills?: number | null }): { quantity?: string; refills?: number } {
  const out: { quantity?: string; refills?: number } = {};
  if (m.quantity != null) out.quantity = m.quantityUnit ? `${m.quantity} ${m.quantityUnit}` : String(m.quantity);
  if (m.refills != null && m.refills > 0) out.refills = m.refills;
  return out;
}
