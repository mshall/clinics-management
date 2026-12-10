import { UnprocessableEntityException } from "@nestjs/common";
import type { PrismaService } from "../prisma/prisma.service";

type Ref = { sourceType: string; sourceId: string };
type Finder = (prisma: PrismaService, tenantId: string, ids: string[]) => Promise<number>;

/** The records an action may cite. Each lookup is scoped to the organisation. */
const SOURCES: Record<string, Finder> = {
  appointment: (p, tenantId, ids) => p.appointment.count({ where: { tenantId, id: { in: ids } } }),
  encounter: (p, tenantId, ids) => p.encounter.count({ where: { tenantId, id: { in: ids } } }),
  invoice: (p, tenantId, ids) => p.invoice.count({ where: { tenantId, id: { in: ids } } }),
  invoice_line: (p, tenantId, ids) => p.invoiceLine.count({ where: { id: { in: ids }, invoice: { tenantId } } }),
  billing_payment: (p, tenantId, ids) => p.billingPayment.count({ where: { tenantId, id: { in: ids } } }),
  billing_refund: (p, tenantId, ids) => p.billingRefund.count({ where: { tenantId, id: { in: ids } } }),
  revenue_entry: (p, tenantId, ids) => p.revenueEntry.count({ where: { tenantId, id: { in: ids } } }),
  expense: (p, tenantId, ids) => p.expense.count({ where: { tenantId, id: { in: ids } } }),
  claim_batch: (p, tenantId, ids) => p.claimBatch.count({ where: { tenantId, id: { in: ids } } }),
  claim_line: (p, tenantId, ids) => p.claimLine.count({ where: { tenantId, id: { in: ids } } }),
  claim_denial: (p, tenantId, ids) => p.claimDenialWork.count({ where: { tenantId, id: { in: ids } } }),
};

/**
 * Completion evidence and measurement sources must point at records that exist in this organisation: free text is not evidence.
 * This proves the cited record exists, not that the business outcome happened; the verify step stays a second person's judgement.
 */
export async function assertEvidenceExists(prisma: PrismaService, tenantId: string, refs: Ref[]): Promise<void> {
  const byType = new Map<string, Set<string>>();
  for (const r of refs) {
    if (!Object.hasOwn(SOURCES, r.sourceType)) {
      throw new UnprocessableEntityException({ code: "EVIDENCE_TYPE_UNSUPPORTED", message: `Evidence must cite one of: ${Object.keys(SOURCES).join(", ")}` });
    }
    byType.set(r.sourceType, (byType.get(r.sourceType) ?? new Set()).add(r.sourceId));
  }
  for (const [type, ids] of byType) {
    if ((await SOURCES[type]!(prisma, tenantId, [...ids])) !== ids.size) {
      throw new UnprocessableEntityException({ code: "EVIDENCE_NOT_FOUND", message: `A cited ${type} record does not exist in this organisation` });
    }
  }
}
