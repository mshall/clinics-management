import { BadRequestException, Injectable, Optional } from "@nestjs/common";
import type { JwtUser } from "../auth/jwt-user";
import { FeatureFlagsService, requireFeature } from "../feature-flags/feature-flags-public";
import { PrismaService } from "../prisma/prisma.service";
import { computeInvoiceState, type InvoiceStatus } from "./invoice-lifecycle";
import { InvoicesService } from "./invoices.service";

export const INVOICE_LIFECYCLE_FLAG = "clinic.invoice_lifecycle";

export type StatementRow = { invoiceId: string; invoiceNumber: string; issueDate: string; currency: string; chargedMinor: number; paidMinor: number; creditedMinor: number; balanceMinor: number; status: InvoiceStatus; runningBalanceMinor: number };

/**
 * CM07 (clinic.invoice_lifecycle, launch-locked OFF; SHADOW first): a read-only patient account statement with the derived status and balance per invoice.
 * The invoices listed are exactly the ones today's invoice list shows this viewer (InvoicesService.list), so money visibility rules are unchanged.
 * Nothing is stored and nothing changes how money is taken.
 */
@Injectable()
export class InvoiceStatementService {
  constructor(private readonly prisma: PrismaService, private readonly invoices: InvoicesService, @Optional() private readonly flags?: FeatureFlagsService) {}

  async statement(tenantId: string, viewer: JwtUser, patientId: string) {
    if (!patientId?.trim()) throw new BadRequestException("patientId is required");
    if (this.flags) await requireFeature(this.flags, tenantId, INVOICE_LIFECYCLE_FLAG);
    const visible = await this.invoices.list(tenantId, viewer, { patientId });
    const ids = visible.map((v) => v.id);
    if (!ids.length) return { patientId, currencies: {}, rows: [] as StatementRow[] };
    const [rows, credits] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { tenantId, id: { in: ids } },
        select: { id: true, invoiceNumber: true, issueDate: true, currency: true, lines: { select: { amountPaid: true, quantity: true, unitPrice: true, discountPercent: true, taxPercent: true } }, billingPayments: { select: { allocations: { select: { amount: true } } } } },
        orderBy: [{ issueDate: "asc" }, { invoiceNumber: "asc" }],
      }),
      this.prisma.creditNote.findMany({ where: { tenantId, invoiceId: { in: ids } }, select: { invoiceId: true, amount: true } }),
    ]);
    const running: Record<string, number> = {};
    const out: StatementRow[] = rows.map((r) => {
      const s = computeInvoiceState({
        lines: r.lines.map((l) => ({ amountPaid: Number(l.amountPaid), quantity: Number(l.quantity), unitPrice: l.unitPrice == null ? null : Number(l.unitPrice), discountPercent: Number(l.discountPercent), taxPercent: Number(l.taxPercent) })),
        paymentAllocations: r.billingPayments.flatMap((p) => p.allocations.map((a) => Number(a.amount))),
        creditNotes: credits.filter((c) => c.invoiceId === r.id).map((c) => Number(c.amount)),
      });
      running[r.currency] = (running[r.currency] ?? 0) + s.balanceMinor;
      return { invoiceId: r.id, invoiceNumber: r.invoiceNumber, issueDate: r.issueDate.toISOString(), currency: r.currency, chargedMinor: s.chargedMinor, paidMinor: s.paidMinor, creditedMinor: s.creditedMinor, balanceMinor: s.balanceMinor, status: s.status, runningBalanceMinor: running[r.currency]! };
    });
    return { patientId, currencies: Object.fromEntries(Object.entries(running).map(([c, b]) => [c, { balanceMinor: b }])), rows: out };
  }
}
