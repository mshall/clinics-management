/**
 * CM07 (founder-approved, HIGH risk: SHADOW only, flag clinic.invoice_lifecycle OFF): invoice status and balance DERIVED from what is already stored.
 * Nothing is written and nothing replaces today's money path (postRevenue stays the single revenue path). All amounts in minor units.
 *
 *  - charged: per line, quantity x unit price less the line discount when a unit price is recorded; otherwise the line's amountPaid (today's
 *    receipt-style line: what was charged is what was paid). Prices are VAT-inclusive in this product (common/vat-breakdown), so the line's tax percent
 *    only splits the amount for printing and is never added on top;
 *  - paid: the allocations of the billing payments linked to the invoice when there are any; otherwise the sum of the lines' amountPaid (receipt-style);
 *  - credited: the credit notes linked to the invoice;
 *  - balance = charged - paid - credited; status from the balance (no stored status, no draft: an invoice exists only once issued).
 */
export type InvoiceStatus = "ISSUED" | "PART_PAID" | "PAID" | "OVERPAID" | "CREDITED";
export type LineInput = { amountPaid: number | string; quantity: number | string; unitPrice: number | string | null; discountPercent: number | string; taxPercent: number | string };
export type InvoiceInput = { lines: LineInput[]; paymentAllocations: (number | string)[]; creditNotes: (number | string)[] };
export type InvoiceState = { chargedMinor: number; paidMinor: number; creditedMinor: number; balanceMinor: number; status: InvoiceStatus; paidSource: "PAYMENTS" | "RECEIPT_LINES" };

const toMinor = (v: number | string) => Math.round(Number(v) * 100);

/** One line's charge in minor units (VAT-inclusive price; half-up rounding once, at the end, the way a printed line shows it). */
export function lineChargeMinor(l: LineInput): number {
  if (l.unitPrice == null) return toMinor(l.amountPaid);
  const gross = Number(l.quantity) * Number(l.unitPrice);
  return Math.round(gross * (1 - Number(l.discountPercent) / 100) * 100);
}

export function computeInvoiceState(i: InvoiceInput): InvoiceState {
  const chargedMinor = i.lines.reduce((s, l) => s + lineChargeMinor(l), 0);
  const viaPayments = i.paymentAllocations.length > 0;
  const paidMinor = viaPayments ? i.paymentAllocations.reduce<number>((s, a) => s + toMinor(a), 0) : i.lines.reduce((s, l) => s + toMinor(l.amountPaid), 0);
  const creditedMinor = i.creditNotes.reduce<number>((s, c) => s + toMinor(c), 0);
  const balanceMinor = chargedMinor - paidMinor - creditedMinor;
  const status: InvoiceStatus =
    creditedMinor > 0 && balanceMinor <= 0 && paidMinor < chargedMinor ? "CREDITED"
      : balanceMinor < 0 ? "OVERPAID"
        : balanceMinor === 0 ? "PAID"
          : paidMinor + creditedMinor > 0 ? "PART_PAID"
            : "ISSUED";
  return { chargedMinor, paidMinor, creditedMinor, balanceMinor, status, paidSource: viaPayments ? "PAYMENTS" : "RECEIPT_LINES" };
}
