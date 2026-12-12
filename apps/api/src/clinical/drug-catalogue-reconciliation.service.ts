import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

/** One record from an authorised, licensed update feed (EDA access is NOT confirmed; no scraping, no assumed API). Supplied by a human-run import. */
export type CatalogueUpdateRecord = {
  registrationNo: string;
  status: "ACTIVE" | "RECALLED" | "WITHDRAWN";
  reason?: string;
  sourceUpdatedAt?: string;
  sourceRecordRef?: string;
};

export type ReconciliationPlan = {
  recall: { registrationNo: string; reason: string | null }[];
  withdraw: { registrationNo: string }[];
  reinstate: { registrationNo: string }[];
  unmatched: string[];
};

/** Pure: compare feed records with the registration numbers the catalogue holds. Unmatched records are reported, never created. */
export function planReconciliation(records: CatalogueUpdateRecord[], knownRegistrationNos: Set<string>): ReconciliationPlan {
  const plan: ReconciliationPlan = { recall: [], withdraw: [], reinstate: [], unmatched: [] };
  for (const r of records) {
    const no = r.registrationNo?.trim();
    if (!no) continue;
    if (!knownRegistrationNos.has(no)) { plan.unmatched.push(no); continue; }
    if (r.status === "RECALLED") plan.recall.push({ registrationNo: no, reason: r.reason?.trim() || null });
    else if (r.status === "WITHDRAWN") plan.withdraw.push({ registrationNo: no });
    else plan.reinstate.push({ registrationNo: no });
  }
  return plan;
}

/** Skeleton job (CS-01): applies recall/withdrawal status to the active catalogue of a market. Not scheduled; run by an operator with a reviewed feed. */
@Injectable()
export class DrugCatalogueReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async reconcile(marketId: string, records: CatalogueUpdateRecord[], opts: { dryRun?: boolean } = {}): Promise<ReconciliationPlan> {
    const products = await this.prisma.drugProduct.findMany({
      where: { marketId, isActive: true, registrationNo: { not: null } },
      select: { registrationNo: true },
    });
    const plan = planReconciliation(records, new Set(products.map((p) => p.registrationNo!)));
    if (opts.dryRun) return plan;
    const byNo = new Map(records.map((r) => [r.registrationNo.trim(), r]));
    const stamp = (no: string) => ({
      sourceRecordRef: byNo.get(no)?.sourceRecordRef ?? null,
      sourceUpdatedAt: byNo.get(no)?.sourceUpdatedAt ? new Date(byNo.get(no)!.sourceUpdatedAt!) : null,
    });
    const now = new Date();
    for (const r of plan.recall) await this.prisma.drugProduct.updateMany({ where: { marketId, isActive: true, registrationNo: r.registrationNo }, data: { recalledAt: now, recallReason: r.reason, ...stamp(r.registrationNo) } });
    for (const r of plan.withdraw) await this.prisma.drugProduct.updateMany({ where: { marketId, isActive: true, registrationNo: r.registrationNo }, data: { withdrawnAt: now, ...stamp(r.registrationNo) } });
    for (const r of plan.reinstate) await this.prisma.drugProduct.updateMany({ where: { marketId, isActive: true, registrationNo: r.registrationNo }, data: { recalledAt: null, recallReason: null, withdrawnAt: null, ...stamp(r.registrationNo) } });
    return plan;
  }
}
