import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  ClaimBatchStatus,
  ClaimLineStatus,
  Prisma,
  RemittanceLineMatchStatus,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { JwtUser } from "../auth/jwt-user";
import { PrismaService } from "../prisma/prisma.service";
import { canApproveRefunds, canHandlePatientMoney, roundMoney } from "./patient-money";
import { insuranceRcm as rcm } from "@kiorex/engines";
import { PAYER_B2B_INVOICE_TOPIC } from "./claims";
import {
  claimExportChecklist,
  exportClaimBatchCsv,
  previewRemittanceCsv,
  type ClaimExportLine,
} from "./claims-file-exchange";

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

@Injectable()
export class ClaimsService {
  constructor(private readonly prisma: PrismaService) {}

  private assertFinance(user: JwtUser) {
    if (!canHandlePatientMoney(user) && !canApproveRefunds(user)) {
      throw new ForbiddenException("Your role cannot manage claims");
    }
  }

  listPayers(tenantId: string) {
    return this.prisma.payerCompany.findMany({
      where: { tenantId, active: true },
      orderBy: { nameEn: "asc" },
      include: { _count: { select: { contractPrices: true, claimBatches: true } } },
    });
  }

  async upsertPayer(
    tenantId: string,
    user: JwtUser,
    body: { id?: string; nameEn: string; nameAr?: string; contractRef?: string; active?: boolean },
  ) {
    this.assertFinance(user);
    if (!body.nameEn?.trim()) throw new BadRequestException("nameEn is required");
    if (body.id) {
      const existing = await this.prisma.payerCompany.findFirst({ where: { id: body.id, tenantId } });
      if (!existing) throw new NotFoundException("Payer not found");
      return this.prisma.payerCompany.update({
        where: { id: body.id },
        data: {
          nameEn: body.nameEn.trim(),
          nameAr: body.nameAr?.trim() ?? existing.nameAr,
          contractRef: body.contractRef ?? existing.contractRef,
          active: body.active ?? existing.active,
        },
      });
    }
    return this.prisma.payerCompany.create({
      data: {
        tenantId,
        nameEn: body.nameEn.trim(),
        nameAr: body.nameAr?.trim() ?? "",
        contractRef: body.contractRef ?? null,
        active: body.active ?? true,
      },
    });
  }

  listBatches(tenantId: string, opts: { payerCompanyId?: string; status?: ClaimBatchStatus } = {}) {
    return this.prisma.claimBatch.findMany({
      where: {
        tenantId,
        ...(opts.payerCompanyId ? { payerCompanyId: opts.payerCompanyId } : {}),
        ...(opts.status ? { status: opts.status } : {}),
      },
      include: {
        payerCompany: { select: { id: true, nameEn: true, nameAr: true } },
        _count: { select: { lines: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async getBatch(tenantId: string, batchId: string) {
    const batch = await this.prisma.claimBatch.findFirst({
      where: { id: batchId, tenantId },
      include: {
        payerCompany: true,
        lines: { orderBy: { createdAt: "asc" } },
        remittances: { include: { lines: true }, orderBy: { receivedAt: "desc" } },
      },
    });
    if (!batch) throw new NotFoundException("Claim batch not found");
    return batch;
  }

  async createBatch(
    tenantId: string,
    user: JwtUser,
    body: {
      payerCompanyId: string;
      periodFrom: string;
      periodTo: string;
      currency?: string;
      invoiceIds?: string[];
    },
  ) {
    this.assertFinance(user);
    const payer = await this.prisma.payerCompany.findFirst({
      where: { id: body.payerCompanyId, tenantId, active: true },
    });
    if (!payer) throw new NotFoundException("Payer company not found");
    const periodFrom = new Date(body.periodFrom);
    const periodTo = new Date(body.periodTo);
    if (Number.isNaN(periodFrom.getTime()) || Number.isNaN(periodTo.getTime()) || periodTo < periodFrom) {
      throw new BadRequestException("Invalid period");
    }

    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenantId,
        payerCompanyId: body.payerCompanyId,
        issueDate: { gte: periodFrom, lte: new Date(periodTo.getTime() + 24 * 60 * 60 * 1000 - 1) },
        ...(body.invoiceIds?.length ? { id: { in: body.invoiceIds } } : {}),
      },
      include: { lines: true },
    });

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.claimBatch.create({
        data: {
          tenantId,
          payerCompanyId: body.payerCompanyId,
          periodFrom,
          periodTo,
          currency: body.currency ?? invoices[0]?.currency ?? "EGP",
          status: ClaimBatchStatus.DRAFT,
          createdByUserId: user.userId,
        },
      });

      for (const inv of invoices) {
        const lineTotal = inv.lines.reduce((s, l) => s + num(l.amountPaid), 0);
        if (lineTotal <= 0) continue;
        const already = await tx.claimLine.findFirst({
          where: { tenantId, invoiceId: inv.id, status: { not: ClaimLineStatus.REJECTED } },
        });
        if (already) continue;
        const copayPct = await this.copayPercent(tx, tenantId, body.payerCompanyId, inv.lines[0]?.serviceCatalogItemId);
        const copay = roundMoney((lineTotal * copayPct) / 100);
        const claimed = roundMoney(lineTotal - copay);
        await tx.claimLine.create({
          data: {
            tenantId,
            batchId: batch.id,
            invoiceId: inv.id,
            invoiceLineId: null,
            patientId: inv.patientId,
            externalRef: inv.invoiceNumber,
            amountClaimed: new Prisma.Decimal(claimed),
            amountCopay: new Prisma.Decimal(copay),
            status: ClaimLineStatus.PENDING,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          actorId: user.userId,
          action: "CLAIM_BATCH_CREATED",
          resource: "ClaimBatch",
          resourceId: batch.id,
          metadata: { payerCompanyId: body.payerCompanyId, invoiceCount: invoices.length },
        },
      });

      return tx.claimBatch.findUniqueOrThrow({
        where: { id: batch.id },
        include: { lines: true, payerCompany: true },
      });
    });
  }

  private async copayPercent(
    tx: Prisma.TransactionClient,
    tenantId: string,
    payerCompanyId: string,
    catalogItemId: string | null | undefined,
  ): Promise<number> {
    if (!catalogItemId) return 0;
    const price = await tx.contractServicePrice.findFirst({
      where: {
        tenantId,
        payerCompanyId,
        catalogItemId,
        effectiveFrom: { lte: new Date() },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
      orderBy: { effectiveFrom: "desc" },
    });
    return price ? num(price.patientCopayPercent) : 0;
  }

  async submitBatch(tenantId: string, user: JwtUser, batchId: string) {
    this.assertFinance(user);
    const batch = await this.prisma.claimBatch.findFirst({
      where: { id: batchId, tenantId },
      include: { lines: true, payerCompany: true },
    });
    if (!batch) throw new NotFoundException("Claim batch not found");
    if (batch.status !== ClaimBatchStatus.DRAFT && batch.status !== ClaimBatchStatus.REJECTED) {
      throw new BadRequestException({ message: "Only draft or rejected batches can be submitted", code: "CLAIM_BATCH_NOT_SUBMITTABLE" });
    }
    if (!batch.lines.length) throw new BadRequestException("Batch has no claim lines");

    const total = batch.lines.reduce((s, l) => s + num(l.amountClaimed), 0);
    const b2bInvoiceNumber = `B2B-${batch.payerCompany.contractRef ?? batch.payerCompanyId.slice(-6)}-${Date.now()}`;
    const b2bInvoicePayload = {
      kind: "payer_claim_invoice",
      batchId: batch.id,
      payerCompanyId: batch.payerCompanyId,
      payerNameEn: batch.payerCompany.nameEn,
      invoiceNumber: b2bInvoiceNumber,
      currency: batch.currency,
      totalAmount: total,
      lineCount: batch.lines.length,
      periodFrom: batch.periodFrom.toISOString().slice(0, 10),
      periodTo: batch.periodTo.toISOString().slice(0, 10),
      lines: batch.lines.map((l) => ({
        externalRef: l.externalRef,
        amountClaimed: num(l.amountClaimed),
        amountCopay: num(l.amountCopay),
      })),
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.claimBatch.update({
        where: { id: batchId },
        data: {
          status: ClaimBatchStatus.SUBMITTED,
          submittedAt: new Date(),
          b2bInvoiceNumber,
          b2bInvoicePayload,
        },
        include: { lines: true, payerCompany: true },
      });
      await tx.claimLine.updateMany({
        where: { batchId, status: { in: [ClaimLineStatus.PENDING, ClaimLineStatus.REJECTED, ClaimLineStatus.RESUBMITTED] } },
        data: { status: ClaimLineStatus.SUBMITTED, rejectionReason: null },
      });
      await tx.outboxEvent.create({
        data: {
          tenantId,
          type: PAYER_B2B_INVOICE_TOPIC,
          aggregateType: "ClaimBatch",
          aggregateId: batchId,
          target: "INTERNAL",
          status: "PENDING",
          payload: b2bInvoicePayload,
          nextAttemptAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorId: user.userId,
          action: "CLAIM_BATCH_SUBMITTED",
          resource: "ClaimBatch",
          resourceId: batchId,
          metadata: { b2bInvoiceNumber, totalAmount: total },
        },
      });
      return updated;
    });
  }

  async rejectLine(tenantId: string, user: JwtUser, lineId: string, reason: string) {
    this.assertFinance(user);
    if (!reason?.trim()) throw new BadRequestException("rejection reason is required");
    const line = await this.prisma.claimLine.findFirst({ where: { id: lineId, tenantId } });
    if (!line) throw new NotFoundException("Claim line not found");
    const updated = await this.prisma.claimLine.update({
      where: { id: lineId },
      data: { status: ClaimLineStatus.REJECTED, rejectionReason: reason.trim() },
    });
    await this.prisma.auditLog.create({
      data: {
        tenantId,
        actorId: user.userId,
        action: "CLAIM_LINE_REJECTED",
        resource: "ClaimLine",
        resourceId: lineId,
        metadata: { reason: reason.trim(), batchId: line.batchId },
      },
    });
    return updated;
  }

  async resubmitLine(tenantId: string, user: JwtUser, lineId: string) {
    this.assertFinance(user);
    const line = await this.prisma.claimLine.findFirst({
      where: { id: lineId, tenantId },
      include: { batch: true },
    });
    if (!line) throw new NotFoundException("Claim line not found");
    if (line.status !== ClaimLineStatus.REJECTED) {
      throw new BadRequestException({ message: "Only rejected lines can be resubmitted", code: "CLAIM_LINE_NOT_REJECTED" });
    }

    return this.prisma.$transaction(async (tx) => {
      let batchId = line.batchId;
      if (line.batch.status === ClaimBatchStatus.CLOSED || line.batch.status === ClaimBatchStatus.PAID) {
        const fresh = await tx.claimBatch.create({
          data: {
            tenantId,
            payerCompanyId: line.batch.payerCompanyId,
            periodFrom: line.batch.periodFrom,
            periodTo: line.batch.periodTo,
            currency: line.batch.currency,
            status: ClaimBatchStatus.DRAFT,
            createdByUserId: user.userId,
          },
        });
        batchId = fresh.id;
      } else if (line.batch.status === ClaimBatchStatus.SUBMITTED) {
        await tx.claimBatch.update({
          where: { id: line.batchId },
          data: { status: ClaimBatchStatus.DRAFT, submittedAt: null },
        });
      }

      const created = await tx.claimLine.create({
        data: {
          tenantId,
          batchId,
          invoiceId: line.invoiceId,
          invoiceLineId: line.invoiceLineId,
          patientId: line.patientId,
          preAuthId: line.preAuthId,
          externalRef: `${line.externalRef}-R`,
          amountClaimed: line.amountClaimed,
          amountCopay: line.amountCopay,
          status: ClaimLineStatus.RESUBMITTED,
          resubmissionOfId: line.id,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          actorId: user.userId,
          action: "CLAIM_LINE_RESUBMITTED",
          resource: "ClaimLine",
          resourceId: created.id,
          metadata: { previousLineId: line.id, batchId },
        },
      });
      return created;
    });
  }

  /** Semi-automated CSV export of a claim batch (manual / file-based partner submission). */
  async exportBatchCsv(tenantId: string, user: JwtUser, batchId: string) {
    this.assertFinance(user);
    const batch = await this.prisma.claimBatch.findFirst({
      where: { id: batchId, tenantId },
      include: { lines: { orderBy: { createdAt: "asc" } } },
    });
    if (!batch) throw new NotFoundException("Claim batch not found");
    const periodFrom = batch.periodFrom.toISOString().slice(0, 10);
    const lines: ClaimExportLine[] = batch.lines.map((l) => ({
      batchId: batch.id,
      batchExternalRef: batch.b2bInvoiceNumber ?? batch.id,
      lineId: l.id,
      externalRef: l.externalRef,
      patientRef: l.patientId,
      serviceDate: periodFrom,
      code: l.externalRef,
      amountClaimed: num(l.amountClaimed),
      currency: batch.currency ?? "EGP",
      status: l.status,
      payerCompanyId: batch.payerCompanyId,
    }));
    const checklist = claimExportChecklist(lines);
    const csv = exportClaimBatchCsv(lines, { bom: true });
    return { checklist, csv, lineCount: lines.length, batchId: batch.id };
  }

  /** Dry-run remittance CSV against open lines — no writes. */
  async previewRemittanceCsvFile(
    tenantId: string,
    user: JwtUser,
    body: { payerCompanyId: string; batchId?: string; csvText: string },
  ) {
    this.assertFinance(user);
    if (!body.csvText?.trim()) throw new BadRequestException("csvText is required");
    const payer = await this.prisma.payerCompany.findFirst({ where: { id: body.payerCompanyId, tenantId } });
    if (!payer) throw new NotFoundException("Payer company not found");
    const claimLines = await this.prisma.claimLine.findMany({
      where: {
        tenantId,
        ...(body.batchId ? { batchId: body.batchId } : { batch: { payerCompanyId: body.payerCompanyId } }),
        status: { in: [ClaimLineStatus.SUBMITTED, ClaimLineStatus.ACCEPTED, ClaimLineStatus.PENDING, ClaimLineStatus.RESUBMITTED] },
      },
    });
    return previewRemittanceCsv(
      body.csvText,
      claimLines.map((l) => ({
        id: l.id,
        externalRef: l.externalRef,
        amountClaimed: num(l.amountClaimed),
        status: l.status,
      })),
    );
  }

  /**
   * V4.1 E2 — durable, atomic remittance import.
   * Each line is its own database transaction: INSERT receipt (unique tenantId+sourceKey, ON CONFLICT DO NOTHING) →
   * classify → lock + settle the claim line → mark the receipt APPLIED → audit. A crash at any boundary rolls the whole
   * line back, so a retry can never double-settle or lose a payment. Replays are DUPLICATE; the same identity with
   * another payload hash is quarantined (conflictCount) and never settles. Amount-only is SUGGESTED, never settled.
   */
  async importRemittance(
    tenantId: string,
    user: JwtUser,
    body: {
      payerCompanyId: string;
      batchId?: string;
      reference: string;
      currency?: string;
      lines: { externalRef: string; amount: number; lineRef?: string }[];
    },
  ) {
    this.assertFinance(user);
    const reference = body.reference?.trim();
    if (!reference) throw new BadRequestException("reference is required");
    if (!body.lines?.length) throw new BadRequestException("remittance lines required");
    const currency = (body.currency ?? "EGP").trim();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException("currency must be an ISO 4217 code");
    const payer = await this.prisma.payerCompany.findFirst({ where: { id: body.payerCompanyId, tenantId } });
    if (!payer) throw new NotFoundException("Payer company not found");

    // Money: whole minor units only — never silently rounded.
    const occurrences = new Map<string, number>();
    const prepared = body.lines.map((r) => {
      const amount = Number(r.amount);
      const minor = Math.round(amount * 100);
      if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(minor) || Math.abs(amount * 100 - minor) > 1e-6) {
        throw new BadRequestException(`amount must be a non-negative amount with at most 2 decimals (got ${String(r.amount)})`);
      }
      const ref = String(r.externalRef ?? "").trim();
      if (!ref) throw new BadRequestException("externalRef is required on every line");
      const k = ref.toUpperCase();
      const n = (occurrences.get(k) ?? 0) + 1;
      occurrences.set(k, n);
      const lineRef = r.lineRef?.trim() || `${k}#${n}`;
      const line: ReturnType<typeof Object> & { tenantRef: string; payerRef: string; remittanceRef: string; lineRef: string; currency: string; externalClaimRef: string; amountMinor: number } = {
        tenantRef: tenantId, payerRef: payer.id, remittanceRef: reference, lineRef, currency, externalClaimRef: ref, amountMinor: minor,
      };
      return { line, amount: minor / 100 };
    });

    type LineResult = { lineRef: string; externalRef: string; amount: number; state: "APPLIED" | "SUGGESTED" | "NEEDS_REVIEW" | "DUPLICATE" | "REJECTED"; reason?: string; claimLineId?: string; receiptId?: string };
    const results: LineResult[] = [];
    let headerId: string | null = null;

    for (const { line, amount } of prepared) {
      const sourceKey = rcm.remittanceSourceKey(line);
      const payloadHash = rcm.remittancePayloadHash(line);
      const res = await this.prisma.$transaction(async (tx): Promise<LineResult> => {
        // serialize header find-or-create per (tenant, payer, reference, currency)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}|${payer.id}|${reference}|${currency}`}))`;
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "ClaimRemittanceReceipt"
            ("id","tenantId","payerCompanyId","sourceKey","payloadHash","remittanceRef","lineRef","externalRef","amountMinor","currency","state","version","createdAt","updatedAt")
          VALUES (${`rr_${randomUUID()}`},${tenantId},${payer.id},${sourceKey},${payloadHash},${reference},${line.lineRef},${line.externalClaimRef},${BigInt(line.amountMinor)},${currency},'RECEIVED',1,now(),now())
          ON CONFLICT ("tenantId","sourceKey") DO NOTHING
          RETURNING "id"`;
        const base = { lineRef: line.lineRef, externalRef: line.externalClaimRef, amount };
        if (inserted.length === 0) {
          const prev = await tx.claimRemittanceReceipt.findUniqueOrThrow({ where: { tenantId_sourceKey: { tenantId, sourceKey } } });
          if (prev.payloadHash !== payloadHash) {
            await tx.claimRemittanceReceipt.update({ where: { id: prev.id }, data: { conflictCount: { increment: 1 }, lastConflictHash: payloadHash } });
            await tx.auditLog.create({ data: { tenantId, actorId: user.userId, action: "CLAIM_REMITTANCE_CONFLICT", resource: "ClaimRemittanceReceipt", resourceId: prev.id, metadata: { reference, lineRef: line.lineRef } } });
            return { ...base, state: "NEEDS_REVIEW", reason: "PAYLOAD_CONFLICT", receiptId: prev.id };
          }
          return { ...base, state: "DUPLICATE", receiptId: prev.id, ...(prev.claimLineId ? { claimLineId: prev.claimLineId } : {}) };
        }
        const receiptId = inserted[0]!.id;

        // header (one per reference)
        let header = await tx.claimRemittance.findFirst({ where: { tenantId, payerCompanyId: payer.id, reference, currency }, orderBy: { createdAt: "asc" } });
        if (!header) {
          header = await tx.claimRemittance.create({ data: { tenantId, payerCompanyId: payer.id, batchId: body.batchId ?? null, reference, totalAmount: new Prisma.Decimal(0), currency } });
        }
        headerId = header.id;

        // Lock candidate claim lines (same tenant, payer, currency) so racing remittances serialize on the claim.
        const open = await tx.$queryRaw<Array<{ id: string; externalRef: string; amountClaimed: Prisma.Decimal }>>`
          SELECT l."id", l."externalRef", l."amountClaimed"
          FROM "ClaimLine" l JOIN "ClaimBatch" b ON b."id" = l."batchId"
          WHERE l."tenantId" = ${tenantId} AND b."payerCompanyId" = ${payer.id} AND b."currency" = ${currency}
            AND l."status" IN ('SUBMITTED','ACCEPTED','PENDING','RESUBMITTED')
            ${body.batchId ? Prisma.sql`AND l."batchId" = ${body.batchId}` : Prisma.empty}
          FOR UPDATE OF l`;
        const c = rcm.classifyRemittanceLine(
          open.map((o) => ({ claimId: o.id, externalClaimRef: o.externalRef, expectedMinor: Math.round(Number(o.amountClaimed) * 100), currency })),
          new Set<string>(),
          line,
        );
        let state: LineResult["state"];
        let claimLineId: string | undefined;
        if (c.state === "MATCHED") {
          await tx.claimLine.update({ where: { id: c.claimId! }, data: { status: ClaimLineStatus.PAID, amountPaid: new Prisma.Decimal(amount), amountApproved: new Prisma.Decimal(amount) } });
          state = "APPLIED";
          claimLineId = c.claimId;
        } else {
          state = c.state;
          claimLineId = c.claimId; // suggestion only; the claim is NOT touched
        }
        await tx.claimRemittanceReceipt.update({
          where: { id: receiptId },
          data: { state, remittanceId: header.id, reason: c.reason, ...(claimLineId ? { claimLineId } : {}), version: { increment: 1 } },
        });
        await tx.claimRemittanceLine.create({
          data: { remittanceId: header.id, claimLineId: state === "APPLIED" ? claimLineId! : null, externalRef: line.externalClaimRef, amount: new Prisma.Decimal(amount), status: state === "APPLIED" ? RemittanceLineMatchStatus.MATCHED : RemittanceLineMatchStatus.UNMATCHED },
        });
        await tx.auditLog.create({
          data: { tenantId, actorId: user.userId, action: "CLAIM_REMITTANCE_LINE", resource: "ClaimRemittanceReceipt", resourceId: receiptId, metadata: { reference, lineRef: line.lineRef, state, reason: c.reason } },
        });
        return { ...base, state, reason: c.reason, receiptId, ...(claimLineId ? { claimLineId } : {}) };
      });
      results.push(res);
    }

    // Header totals and batch status are derived from the durable receipts (idempotent, replay-safe).
    const header = headerId
      ? await this.prisma.$transaction(async (tx) => {
          const rs = await tx.claimRemittanceReceipt.findMany({ where: { tenantId, payerCompanyId: payer.id, remittanceRef: reference, currency } });
          const total = rs.reduce((a, r) => a + r.amountMinor, BigInt(0));
          const matched = rs.filter((r) => r.state === "APPLIED").length;
          const h = await tx.claimRemittance.update({
            where: { id: headerId! },
            data: { totalAmount: new Prisma.Decimal(Number(total) / 100), matchedCount: matched, unmatchedCount: rs.length - matched },
            include: { lines: true },
          });
          if (body.batchId) await this.refreshBatchStatus(tx, body.batchId);
          return h;
        })
      : await this.prisma.claimRemittance.findFirst({ where: { tenantId, payerCompanyId: payer.id, reference, currency }, include: { lines: true } });
    const applied = results.filter((r) => r.state === "APPLIED").length;
    const fresh = results.filter((r) => r.state !== "DUPLICATE").length;
    return {
      ...(header ?? {}),
      matchedCount: header?.matchedCount ?? applied,
      unmatchedCount: header?.unmatchedCount ?? 0,
      matchedRatio: fresh === 0 ? 1 : applied / fresh,
      results,
    } as NonNullable<typeof header> & { matchedRatio: number; results: LineResult[] };
  }

  private async refreshBatchStatus(tx: Prisma.TransactionClient, batchId: string) {
    const open = [ClaimLineStatus.SUBMITTED, ClaimLineStatus.ACCEPTED, ClaimLineStatus.PENDING, ClaimLineStatus.RESUBMITTED];
    const remaining = await tx.claimLine.count({ where: { batchId, status: { in: open } } });
    const paid = await tx.claimLine.count({ where: { batchId, status: ClaimLineStatus.PAID } });
    await tx.claimBatch.update({
      where: { id: batchId },
      data: { status: remaining === 0 && paid > 0 ? ClaimBatchStatus.PAID : paid > 0 ? ClaimBatchStatus.PARTIALLY_PAID : ClaimBatchStatus.SUBMITTED },
    });
  }

  /** Receipts that need a human: suggested, unmatched, conflicting. Never consumed by import. */
  async listReviewReceipts(tenantId: string, user: JwtUser, q: { payerCompanyId?: string }) {
    this.assertFinance(user);
    return this.prisma.claimRemittanceReceipt.findMany({
      where: { tenantId, state: { in: ["SUGGESTED", "NEEDS_REVIEW"] }, ...(q.payerCompanyId ? { payerCompanyId: q.payerCompanyId } : {}) },
      orderBy: { createdAt: "asc" },
      take: 500,
    });
  }

  /** Maker step: propose which claim line a reviewable receipt settles. Nothing is settled yet. */
  async proposeReceiptResolution(tenantId: string, user: JwtUser, receiptId: string, body: { claimLineId: string; note?: string }) {
    this.assertFinance(user);
    const r = await this.prisma.claimRemittanceReceipt.findFirst({ where: { id: receiptId, tenantId } });
    if (!r) throw new NotFoundException("Receipt not found");
    if (r.state !== "SUGGESTED" && r.state !== "NEEDS_REVIEW") throw new BadRequestException(`Receipt is ${r.state}, not reviewable`);
    const line = await this.prisma.claimLine.findFirst({ where: { id: body.claimLineId, tenantId } });
    if (!line) throw new NotFoundException("Claim line not found");
    return this.prisma.claimRemittanceReceipt.update({
      where: { id: r.id },
      data: { proposedClaimLineId: line.id, proposedByUserId: user.userId, proposedNote: body.note?.trim() || null, version: { increment: 1 } },
    });
  }

  /** Checker step (must differ from the maker): settles exactly once in a single transaction. */
  async approveReceiptResolution(tenantId: string, user: JwtUser, receiptId: string) {
    this.assertFinance(user);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "ClaimRemittanceReceipt" WHERE "id" = ${receiptId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException("Receipt not found");
      const r = await tx.claimRemittanceReceipt.findUniqueOrThrow({ where: { id: receiptId } });
      if (r.state !== "SUGGESTED" && r.state !== "NEEDS_REVIEW") throw new BadRequestException(`Receipt is ${r.state}: already applied or not reviewable`);
      if (!r.proposedClaimLineId || !r.proposedByUserId) throw new BadRequestException("A resolution has not been proposed (maker step missing)");
      if (r.proposedByUserId === user.userId) throw new ForbiddenException("The maker cannot approve their own resolution — a different user must check it");
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`SELECT "id","status" FROM "ClaimLine" WHERE "id" = ${r.proposedClaimLineId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException("Claim line not found");
      if (!["SUBMITTED", "ACCEPTED", "PENDING", "RESUBMITTED"].includes(locked[0]!.status)) throw new BadRequestException(`Claim line is ${locked[0]!.status}, not open for settlement`);
      const amount = new Prisma.Decimal(Number(r.amountMinor) / 100);
      const line = await tx.claimLine.update({ where: { id: r.proposedClaimLineId }, data: { status: ClaimLineStatus.PAID, amountPaid: amount, amountApproved: amount }, include: { batch: true } });
      const done = await tx.claimRemittanceReceipt.update({ where: { id: r.id }, data: { state: "APPLIED", claimLineId: line.id, approvedByUserId: user.userId, reason: "REVIEWED_MAKER_CHECKER", version: { increment: 1 } } });
      if (r.remittanceId) {
        await tx.claimRemittanceLine.updateMany({ where: { remittanceId: r.remittanceId, externalRef: r.externalRef, claimLineId: null }, data: { claimLineId: line.id, status: RemittanceLineMatchStatus.MATCHED } });
      }
      await this.refreshBatchStatus(tx, line.batchId);
      await tx.auditLog.create({ data: { tenantId, actorId: user.userId, action: "CLAIM_REMITTANCE_REVIEW_APPROVED", resource: "ClaimRemittanceReceipt", resourceId: r.id, metadata: { makerId: r.proposedByUserId, claimLineId: line.id } } });
      return done;
    });
  }
}
