import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { ClaimLineStatus, EncounterStatus, RevenueStatus, UserRole } from "@prisma/client";
import { DateTime } from "luxon";
import type { JwtUser } from "../auth/jwt-user";
import { hasRole } from "../common/effective-roles";
import { PrismaService } from "../prisma/prisma.service";
import { clinicDayZone } from "../scheduling/clinic-day.contract";
import { balances, buildClinicJournal, type ExceptionRow, type PayerReceivable, type PostingInput } from "./clinic-posting-map";

/** On unless switched off with CLINIC_ACCOUNTING_MAP_ENABLED=false. */
export const accountingMapEnabled = (): boolean => process.env.CLINIC_ACCOUNTING_MAP_ENABLED !== "false";

const MAX_ROWS = 20_000;
const minor = (v: unknown) => Math.round(Number(v ?? 0) * 100);

/**
 * ADR-113 — reads Clinic's money records and returns the journal they map to, for a period of the organisation's calendar days.
 * Read-only: nothing is stored or changed, and no existing report uses it. The cut-over date (`CLINIC_ACCOUNTING_CUTOVER`, YYYY-MM-DD) is not
 * chosen yet: while it is unset the result is marked a preview, and once set nothing dated before it is returned.
 */
@Injectable()
export class ClinicAccountingService {
  constructor(private readonly prisma: PrismaService) {}

  async journal(tenantId: string, user: JwtUser, q: { from?: string; to?: string }) {
    if (!accountingMapEnabled()) throw new NotFoundException();
    if (!user.isTenantOwner && !hasRole(user, UserRole.GROUP_ADMIN)) throw new ForbiddenException("Only the organisation owner or a group administrator can open the accounting journal");
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!q.from || !q.to || !iso.test(q.from) || !iso.test(q.to) || q.from > q.to) throw new BadRequestException("from and to are required (YYYY-MM-DD, from <= to)");
    const zone = await clinicDayZone(this.prisma, tenantId);
    const cutOver = iso.test(process.env.CLINIC_ACCOUNTING_CUTOVER ?? "") ? process.env.CLINIC_ACCOUNTING_CUTOVER! : null;
    const from = cutOver && cutOver > q.from ? cutOver : q.from;
    const date = (d: Date) => DateTime.fromJSDate(d).setZone(zone).toISODate()!;

    // Balances depend on earlier records, so everything is mapped and the period is cut afterwards.
    const input = await this.load(tenantId);
    const mapped = buildClinicJournal(input);
    const entries = mapped.entries;
    const exceptions = [...mapped.exceptions, ...(await this.outsideTheMap(tenantId))];
    const inPeriod = (at: Date) => date(at) >= from && date(at) <= q.to!;
    const period = entries.filter((e) => inPeriod(e.at)).map((e) => ({ ...e, date: date(e.at) }));
    const open = exceptions.filter((e) => inPeriod(e.at));
    return {
      basis: "MANAGEMENT_ACCRUAL" as const,
      status: cutOver ? ("FROM_CUT_OVER" as const) : ("PREVIEW_NO_CUT_OVER" as const),
      cutOver,
      from,
      to: q.to,
      timeZone: zone,
      entries: period,
      movementByAccountMinor: balances(period),
      exceptions: open,
      claimReconciliation: await this.reconcile(tenantId, mapped.payerReceivables),
      /** Events of ADR-113 that Clinic keeps no record of, so they never post. */
      notRecorded: ["payer shortfall moved to the patient", "contractual disallowance", "write-off"],
    };
  }

  /**
   * ADR-113 / V4.3 §33 — for every invoice the journal opened with a payer (all dates, not just the period): opened = settled + still open,
   * and what is still open must equal what the claim lines themselves say is unpaid. Differences are listed, never netted off.
   */
  private async reconcile(tenantId: string, receivables: PayerReceivable[]) {
    const lines = await this.prisma.claimLine.findMany({ where: { tenantId, invoiceId: { in: receivables.map((r) => r.invoiceId) } }, select: { invoiceId: true, amountClaimed: true, amountPaid: true, resubmissionOfId: true } });
    const unpaid = new Map<string, number>();
    for (const l of lines) unpaid.set(l.invoiceId, (unpaid.get(l.invoiceId) ?? 0) + (l.resubmissionOfId ? 0 : minor(l.amountClaimed)) - minor(l.amountPaid));
    const totals: Record<string, { openedMinor: number; settledMinor: number; stillOpenMinor: number }> = {};
    for (const r of receivables) {
      const t = (totals[r.currency] ??= { openedMinor: 0, settledMinor: 0, stillOpenMinor: 0 });
      t.openedMinor += r.openedMinor;
      t.stillOpenMinor += r.stillOpenMinor;
      t.settledMinor += r.openedMinor - r.stillOpenMinor;
    }
    const differences = receivables
      .map((r) => ({ invoiceId: r.invoiceId, currency: r.currency, journalOpenMinor: r.stillOpenMinor, claimLinesOpenMinor: unpaid.get(r.invoiceId) ?? 0 }))
      .filter((d) => d.journalOpenMinor !== d.claimLinesOpenMinor);
    return { totalsByCurrency: totals, differences };
  }

  /** Money Clinic holds that no posting rule reaches. Listed so it is not silently missing; nothing is posted for it. */
  private async outsideTheMap(tenantId: string): Promise<ExceptionRow[]> {
    const take = MAX_ROWS + 1;
    const [revenue, allocations, deposits, lines, settled] = await Promise.all([
      this.prisma.revenueEntry.findMany({ where: { tenantId, status: RevenueStatus.POSTED, grossAmount: { gt: 0 } }, take, select: { id: true, grossAmount: true, currency: true, postedAt: true } }),
      this.prisma.billingPaymentAllocation.findMany({ where: { payment: { tenantId }, revenueEntryId: { not: null } }, take, select: { revenueEntryId: true } }),
      this.prisma.patientDeposit.findMany({ where: { tenantId, revenueEntryId: { not: null } }, take, select: { revenueEntryId: true } }),
      this.prisma.claimLine.findMany({ where: { tenantId }, take, select: { id: true, amountClaimed: true, amountApproved: true, amountPaid: true, status: true, updatedAt: true, batch: { select: { currency: true } } } }),
      this.prisma.claimSettlementEntry.groupBy({ by: ["claimLineId"], where: { tenantId }, _sum: { amountMinor: true } }),
    ]);
    if ([revenue, allocations, deposits, lines].some((rows) => rows.length > MAX_ROWS)) this.tooLarge();
    const linked = new Set([...allocations, ...deposits].map((r) => r.revenueEntryId));
    const ledger = new Map(settled.map((s) => [s.claimLineId, Number(s._sum.amountMinor ?? 0)]));
    const out: ExceptionRow[] = revenue
      .filter((r) => !linked.has(r.id))
      .map((r) => ({ code: "COLLECTION_NOT_LINKED_TO_AN_INVOICE", sourceType: "revenue_entry", sourceId: r.id, currency: r.currency, amountMinor: minor(r.grossAmount), at: r.postedAt }));
    for (const l of lines) {
      const row = { sourceType: "claim_line", sourceId: l.id, currency: l.batch.currency, at: l.updatedAt };
      const outside = minor(l.amountPaid) - (ledger.get(l.id) ?? 0);
      if (outside > 0) out.push({ ...row, code: "PAID_OUTSIDE_THE_SETTLEMENT_LEDGER", amountMinor: outside });
      const short = l.status === ClaimLineStatus.REJECTED ? minor(l.amountClaimed) : l.amountApproved === null ? 0 : minor(l.amountClaimed) - minor(l.amountApproved);
      if (short > 0) out.push({ ...row, code: "SHORTFALL_AWAITING_DECISION", amountMinor: short });
    }
    return out;
  }

  private tooLarge(): never {
    throw new UnprocessableEntityException({ code: "JOURNAL_TOO_LARGE", message: "Too many records to compute the journal; it is not returned in part" });
  }

  private async load(tenantId: string): Promise<PostingInput> {
    const take = MAX_ROWS + 1;
    const [invoices, payments, deposits, settlements, refunds, claimLines] = await Promise.all([
      this.prisma.invoice.findMany({ where: { tenantId }, take, select: { id: true, currency: true, payerCompanyId: true, encounterId: true, issueDate: true, lines: { select: { amountPaid: true } } } }),
      this.prisma.billingPayment.findMany({ where: { tenantId }, take, select: { id: true, invoiceId: true, currency: true, createdAt: true, allocations: { select: { id: true, method: true, amount: true } } } }),
      this.prisma.patientDeposit.findMany({ where: { tenantId, paidAt: { not: null } }, take }),
      this.prisma.claimSettlementEntry.findMany({ where: { tenantId }, take }),
      this.prisma.billingRefund.findMany({ where: { tenantId }, take }),
      this.prisma.claimLine.findMany({ where: { tenantId }, take, select: { id: true, invoiceId: true, amountClaimed: true, amountPaid: true, resubmissionOfId: true } }),
    ]);
    if ([invoices, payments, deposits, settlements, refunds, claimLines].some((rows) => rows.length > MAX_ROWS)) {
      this.tooLarge();
    }
    const encounters = await this.prisma.encounter.findMany({
      where: { tenantId, id: { in: invoices.flatMap((i) => (i.encounterId ? [i.encounterId] : [])) } },
      select: { id: true, status: true, finalizedAt: true, appointmentId: true },
    });
    const visit = new Map(encounters.map((e) => [e.id, e]));
    const claimed = new Map<string, number>();
    // A resubmitted line claims the same money again, so only first submissions count.
    for (const l of claimLines) if (!l.resubmissionOfId) claimed.set(l.invoiceId, (claimed.get(l.invoiceId) ?? 0) + minor(l.amountClaimed));
    const lineInvoice = new Map(claimLines.map((l) => [l.id, l.invoiceId]));
    return {
      invoices: invoices.map((i) => {
        const e = i.encounterId ? visit.get(i.encounterId) : undefined;
        return {
          id: i.id,
          currency: i.currency,
          totalMinor: i.lines.reduce((a, l) => a + minor(l.amountPaid), 0),
          hasPayer: Boolean(i.payerCompanyId) || claimed.has(i.id),
          claimedMinor: claimed.get(i.id) ?? null,
          encounterId: i.encounterId,
          appointmentId: e?.appointmentId ?? null,
          closedAt: e && e.status !== EncounterStatus.DRAFT ? e.finalizedAt : null,
          issuedAt: i.issueDate,
        };
      }),
      payments: payments.map((p) => ({ id: p.id, invoiceId: p.invoiceId, currency: p.currency, at: p.createdAt, allocations: p.allocations.map((a) => ({ id: a.id, method: a.method, amountMinor: minor(a.amount) })) })),
      deposits: deposits.map((d) => ({ id: d.id, appointmentId: d.appointmentId, paymentId: d.paymentId, currency: d.currency, amountMinor: minor(d.amount), method: d.method, status: d.status, paidAt: d.paidAt, releasedAt: d.releasedAt })),
      settlements: settlements.map((s) => ({ id: s.id, invoiceId: lineInvoice.get(s.claimLineId) ?? "", currency: s.currency, amountMinor: Number(s.amountMinor), kind: s.kind, reversesId: s.reversesEntryId, at: s.createdAt })),
      refunds: refunds.map((r) => ({ id: r.id, currency: r.currency, amountMinor: minor(r.amount), method: r.method, status: r.status, requestedBy: r.requestedByUserId, approvedBy: r.approvedByUserId, at: r.decidedAt ?? r.createdAt })),
    };
  }
}
