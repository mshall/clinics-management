import {
  BillingInterval,
  PlanKey,
  PriceUnit,
  Prisma,
  type PrismaClient,
} from "@prisma/client";

import { ensurePlanEntitlements } from "./plans.seed";

/** Demo / pre-launch EG seed amounts — only superseded when still present. */
const LEGACY_DEMO_AMOUNTS = new Set(["499", "4990", "1299", "999", "3499", "699", "9999", "99990", "499.00", "4990.00", "1299.00", "999.00", "3499.00", "699.00", "9999.00", "99990.00"]);

type LaunchPrice = {
  planKey: PlanKey;
  interval: BillingInterval;
  unit: PriceUnit;
  amount: string;
  includedClinicians: number;
  extraClinicianAmount?: string | null;
};

/**
 * Egypt launch list prices (EGP, major units). Clinic and Dental share PlanKey SKUs.
 * Idempotent: never overwrites an operator-changed active amount; only creates a new
 * version when no price exists or the active amount still matches the legacy demo seed.
 */
const EG_LAUNCH: LaunchPrice[] = [
  { planKey: PlanKey.LITE, interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount: "699", includedClinicians: 1 },
  { planKey: PlanKey.LITE, interval: BillingInterval.ANNUAL, unit: PriceUnit.PER_TENANT, amount: "6990", includedClinicians: 1 },
  { planKey: PlanKey.PRO, interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount: "1599", includedClinicians: 5 },
  { planKey: PlanKey.PRO, interval: BillingInterval.ANNUAL, unit: PriceUnit.PER_TENANT, amount: "15990", includedClinicians: 5 },
  { planKey: PlanKey.CLINIC, interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount: "2999", includedClinicians: 10 },
  { planKey: PlanKey.CLINIC, interval: BillingInterval.ANNUAL, unit: PriceUnit.PER_TENANT, amount: "29990", includedClinicians: 10 },
  // Home nursing pilot (not public Clinic cards)
  { planKey: PlanKey.NURSE_AGENCY, interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount: "999", includedClinicians: 10 },
  { planKey: PlanKey.NURSE_PRO, interval: BillingInterval.MONTHLY, unit: PriceUnit.PER_TENANT, amount: "1999", includedClinicians: 30 },
];

function amountKey(a: Prisma.Decimal | string): string {
  return String(a).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Ensures the global plan catalog and Egypt (EG) list prices exist. Idempotent. */
export async function ensurePlanCatalog(prisma: PrismaClient): Promise<void> {
  const eg = await prisma.market.findFirst({ where: { code: "EG" } });
  if (!eg) return;

  await ensurePlanEntitlements(prisma);

  const currency = eg.defaultCurrency || "EGP";
  const now = new Date();

  // Prefer a 30-day standard trial for paid Clinic/Dental when still on schema default 90.
  const cfg = (eg.commercialConfig ?? {}) as Record<string, unknown>;
  const trial = (cfg.trial ?? {}) as Record<string, unknown>;
  if (trial.standardDays === undefined || trial.standardDays === 90) {
    await prisma.market.update({
      where: { id: eg.id },
      data: {
        commercialConfig: {
          ...cfg,
          trial: {
            ...trial,
            standardDays: 30,
            foundingDays: typeof trial.foundingDays === "number" ? Math.max(Number(trial.foundingDays), 30) : 90,
          },
        } as Prisma.InputJsonValue,
      },
    });
  }

  for (const row of EG_LAUNCH) {
    const plan = await prisma.plan.findUnique({ where: { key: row.planKey } });
    if (!plan) continue;
    if (plan.quoteOnly) continue;

    const active = await prisma.planPrice.findFirst({
      where: {
        planId: plan.id,
        marketId: eg.id,
        interval: row.interval,
        unit: row.unit,
        cohortKey: null,
        OR: [{ validTo: null }, { validTo: { gt: now } }],
        validFrom: { lte: now },
      },
      orderBy: { priceVersion: "desc" },
    });

    // Also consider same interval with a different unit (e.g. PRO was PER_CLINICIAN).
    const activeAnyUnit = active ?? (await prisma.planPrice.findFirst({
      where: {
        planId: plan.id,
        marketId: eg.id,
        interval: row.interval,
        cohortKey: null,
        OR: [{ validTo: null }, { validTo: { gt: now } }],
        validFrom: { lte: now },
      },
      orderBy: { priceVersion: "desc" },
    }));

    if (activeAnyUnit) {
      const cur = amountKey(activeAnyUnit.amount);
      const target = amountKey(row.amount);
      if (cur === target && activeAnyUnit.unit === row.unit) continue;
      if (!LEGACY_DEMO_AMOUNTS.has(cur) && cur !== target) {
        // Operator-changed price — leave alone.
        continue;
      }
    }

    const maxVer = await prisma.planPrice.aggregate({
      where: { planId: plan.id, marketId: eg.id, interval: row.interval, unit: row.unit, cohortKey: null },
      _max: { priceVersion: true },
    });
    const nextVer = (maxVer._max.priceVersion ?? 0) + 1;

    if (activeAnyUnit && (!activeAnyUnit.validTo || activeAnyUnit.validTo > now)) {
      await prisma.planPrice.update({
        where: { id: activeAnyUnit.id },
        data: { validTo: now },
      });
    }

    await prisma.planPrice.create({
      data: {
        planId: plan.id,
        marketId: eg.id,
        currency,
        interval: row.interval,
        unit: row.unit,
        amount: new Prisma.Decimal(row.amount),
        includedClinicians: row.includedClinicians,
        extraClinicianAmount:
          row.extraClinicianAmount != null ? new Prisma.Decimal(row.extraClinicianAmount) : null,
        priceVersion: nextVer,
        validFrom: now,
      },
    });
  }
}
