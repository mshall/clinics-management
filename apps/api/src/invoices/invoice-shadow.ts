import { Prisma, type PrismaClient } from "@prisma/client";
import { computeInvoiceState, type InvoiceStatus } from "./invoice-lifecycle";

/**
 * CM07 SHADOW parity report (read only, one READ ONLY REPEATABLE READ snapshot). For invoices issued in [from, to) it derives status and balance and
 * compares them with the money the pilot already closes on:
 *  - receiptVsRevenue: an invoice whose lines are receipt-style must equal the POSTED revenue of its encounter or operation (one invoice each);
 *  - paymentsVsAllocations: a billing payment linked to an invoice must be fully allocated (allocations = payment total);
 *  - cashClose: the billing payments taken in the period versus the allocations of those payments;
 *  - overpaid: invoices whose derived balance is below zero (should not happen).
 * Verdict: PARITY_HOLDS (no mismatch), MISMATCHES, or NO_DATA. Counts, amounts and invoice ids only: no names, no clinical text.
 */
export type ShadowMismatch = { kind: "RECEIPT_VS_REVENUE" | "PAYMENT_NOT_FULLY_ALLOCATED" | "OVERPAID" | "CURRENCY_MIX"; invoiceId: string | null; paymentId: string | null; expectedMinor: number; actualMinor: number };
export type InvoiceShadowReport = {
  generatedAt: string; from: string; to: string; tenantId: string | null;
  invoices: number;
  byStatus: Record<InvoiceStatus, { count: number; balanceMinor: number }>;
  totals: Record<string, { chargedMinor: number; paidMinor: number; creditedMinor: number; balanceMinor: number }>;
  cashClose: Record<string, { paymentsMinor: number; allocatedMinor: number }>;
  mismatches: { count: number; byKind: Record<string, number>; sample: ShadowMismatch[] };
  verdict: "PARITY_HOLDS" | "MISMATCHES" | "NO_DATA";
};

const minor = (d: Prisma.Decimal | number | string | null | undefined) => Math.round(Number(d ?? 0) * 100);
const SAMPLE = 25;

export async function invoiceShadowReport(prisma: PrismaClient, q: { from: Date; to: Date; tenantId?: string }): Promise<InvoiceShadowReport> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const scope = q.tenantId ? { tenantId: q.tenantId } : {};
    const invoices = await tx.invoice.findMany({
      where: { ...scope, issueDate: { gte: q.from, lt: q.to } },
      select: {
        id: true, tenantId: true, currency: true, encounterId: true, operationId: true,
        lines: { select: { amountPaid: true, quantity: true, unitPrice: true, discountPercent: true, taxPercent: true } },
        billingPayments: { select: { id: true, totalAmount: true, currency: true, allocations: { select: { amount: true } } } },
      },
    });
    const ids = invoices.map((i) => i.id);
    const credits = ids.length ? await tx.creditNote.findMany({ where: { invoiceId: { in: ids } }, select: { invoiceId: true, amount: true } }) : [];
    const creditBy = new Map<string, number[]>();
    for (const c of credits) creditBy.set(c.invoiceId!, [...(creditBy.get(c.invoiceId!) ?? []), Number(c.amount)]);

    const encIds = invoices.map((i) => i.encounterId).filter((x): x is string => Boolean(x));
    const opIds = invoices.map((i) => i.operationId).filter((x): x is string => Boolean(x));
    const revenue = encIds.length || opIds.length
      ? await tx.revenueEntry.findMany({ where: { status: "POSTED", OR: [...(encIds.length ? [{ encounterId: { in: encIds } }] : []), ...(opIds.length ? [{ operationId: { in: opIds } }] : [])] }, select: { encounterId: true, operationId: true, grossAmount: true, currency: true } })
      : [];
    const revBy = new Map<string, number>();
    for (const r of revenue) { const k = r.encounterId ? `e:${r.encounterId}` : `o:${r.operationId}`; revBy.set(k, (revBy.get(k) ?? 0) + minor(r.grossAmount)); }
    const invoicesPerLink = new Map<string, number>();
    for (const i of invoices) { const k = i.encounterId ? `e:${i.encounterId}` : i.operationId ? `o:${i.operationId}` : null; if (k) invoicesPerLink.set(k, (invoicesPerLink.get(k) ?? 0) + 1); }

    const byStatus = { ISSUED: { count: 0, balanceMinor: 0 }, PART_PAID: { count: 0, balanceMinor: 0 }, PAID: { count: 0, balanceMinor: 0 }, OVERPAID: { count: 0, balanceMinor: 0 }, CREDITED: { count: 0, balanceMinor: 0 } } as InvoiceShadowReport["byStatus"];
    const totals: InvoiceShadowReport["totals"] = {};
    const mismatches: ShadowMismatch[] = [];
    for (const inv of invoices) {
      const allocations = inv.billingPayments.flatMap((p) => p.allocations.map((a) => Number(a.amount)));
      const s = computeInvoiceState({ lines: inv.lines.map((l) => ({ amountPaid: Number(l.amountPaid), quantity: Number(l.quantity), unitPrice: l.unitPrice == null ? null : Number(l.unitPrice), discountPercent: Number(l.discountPercent), taxPercent: Number(l.taxPercent) })), paymentAllocations: allocations, creditNotes: creditBy.get(inv.id) ?? [] });
      byStatus[s.status].count++;
      byStatus[s.status].balanceMinor += s.balanceMinor;
      const t = (totals[inv.currency] ??= { chargedMinor: 0, paidMinor: 0, creditedMinor: 0, balanceMinor: 0 });
      t.chargedMinor += s.chargedMinor; t.paidMinor += s.paidMinor; t.creditedMinor += s.creditedMinor; t.balanceMinor += s.balanceMinor;
      if (s.status === "OVERPAID") mismatches.push({ kind: "OVERPAID", invoiceId: inv.id, paymentId: null, expectedMinor: s.chargedMinor, actualMinor: s.paidMinor + s.creditedMinor });
      for (const p of inv.billingPayments) {
        if (p.currency !== inv.currency) mismatches.push({ kind: "CURRENCY_MIX", invoiceId: inv.id, paymentId: p.id, expectedMinor: 0, actualMinor: 0 });
        const alloc = p.allocations.reduce((x, a) => x + minor(a.amount), 0);
        if (alloc !== minor(p.totalAmount)) mismatches.push({ kind: "PAYMENT_NOT_FULLY_ALLOCATED", invoiceId: inv.id, paymentId: p.id, expectedMinor: minor(p.totalAmount), actualMinor: alloc });
      }
      const link = inv.encounterId ? `e:${inv.encounterId}` : inv.operationId ? `o:${inv.operationId}` : null;
      if (s.paidSource === "RECEIPT_LINES" && link && invoicesPerLink.get(link) === 1 && revBy.has(link) && revBy.get(link) !== s.paidMinor) {
        mismatches.push({ kind: "RECEIPT_VS_REVENUE", invoiceId: inv.id, paymentId: null, expectedMinor: revBy.get(link)!, actualMinor: s.paidMinor });
      }
    }

    const payments = await tx.billingPayment.findMany({ where: { ...scope, createdAt: { gte: q.from, lt: q.to } }, select: { currency: true, totalAmount: true, allocations: { select: { amount: true } } } });
    const cashClose: InvoiceShadowReport["cashClose"] = {};
    for (const p of payments) {
      const c = (cashClose[p.currency] ??= { paymentsMinor: 0, allocatedMinor: 0 });
      c.paymentsMinor += minor(p.totalAmount);
      c.allocatedMinor += p.allocations.reduce((x, a) => x + minor(a.amount), 0);
    }
    const byKind: Record<string, number> = {};
    for (const m of mismatches) byKind[m.kind] = (byKind[m.kind] ?? 0) + 1;
    const cashOff = Object.values(cashClose).some((c) => c.paymentsMinor !== c.allocatedMinor);
    const verdict = invoices.length === 0 && payments.length === 0 ? "NO_DATA" : mismatches.length || cashOff ? "MISMATCHES" : "PARITY_HOLDS";
    return {
      generatedAt: new Date().toISOString(), from: q.from.toISOString(), to: q.to.toISOString(), tenantId: q.tenantId ?? null,
      invoices: invoices.length, byStatus, totals, cashClose,
      mismatches: { count: mismatches.length, byKind, sample: mismatches.slice(0, SAMPLE) },
      verdict,
    };
  });
}
