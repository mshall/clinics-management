import { PlanKey, Prisma, type PrismaClient } from "@prisma/client";
import { planEntitlementRowsForSeed } from "../src/entitlements/plans-matrix";

/**
 * Egypt launch display names keep PlanKey identifiers (subscriptions freeze planId/planPriceId).
 * LITE → Solo, PRO → Team (highlighted), CLINIC → Center, ENTERPRISE → quote-only.
 * Marketplace-only free path remains the existing acquisition / commission Lite flow (amount may be 0), not the Solo card.
 */
const PLAN_META: Record<
  PlanKey,
  {
    nameEn: string;
    nameAr: string;
    sortOrder: number;
    isPublic: boolean;
    visibility: "PUBLIC" | "PILOT" | "DRAFT";
    highlight: boolean;
    quoteOnly: boolean;
    descriptionEn: string;
    descriptionAr: string;
    includedBranches: number;
  }
> = {
  LITE: {
    nameEn: "Solo",
    nameAr: "فردي",
    sortOrder: 10,
    isPublic: true,
    visibility: "PUBLIC",
    highlight: false,
    quoteOnly: false,
    descriptionEn: "1 doctor, 1 branch, up to 2 staff accounts. Records, scheduling, prescriptions, and invoices.",
    descriptionAr: "طبيب واحد، فرع واحد، حتى حسابين للموظفين. سجلات ومواعيد ووصفات وفواتير.",
    includedBranches: 1,
  },
  PRO: {
    nameEn: "Team",
    nameAr: "فريق",
    sortOrder: 20,
    isPublic: true,
    visibility: "PUBLIC",
    highlight: true,
    quoteOnly: false,
    descriptionEn: "Up to 5 doctors, 1 branch. Recommended for growing clinics.",
    descriptionAr: "حتى ٥ أطباء، فرع واحد. الأنسب للعيادات النامية.",
    includedBranches: 1,
  },
  CLINIC: {
    nameEn: "Center",
    nameAr: "مركز",
    sortOrder: 30,
    isPublic: true,
    visibility: "PUBLIC",
    highlight: false,
    quoteOnly: false,
    descriptionEn: "Up to 10 doctors, 2 branches. Multi-branch operations and integrations.",
    descriptionAr: "حتى ١٠ أطباء، فرعان. تشغيل متعدد الفروع والتكاملات.",
    includedBranches: 2,
  },
  ENTERPRISE: {
    nameEn: "Enterprise",
    nameAr: "مؤسسات",
    sortOrder: 40,
    isPublic: true,
    visibility: "PUBLIC",
    highlight: false,
    quoteOnly: true,
    descriptionEn: "Branches, migration, and integrations quoted by scope. Contact sales.",
    descriptionAr: "الفروع والترحيل والتكاملات بعرض سعر حسب النطاق. تواصل مع المبيعات.",
    includedBranches: -1,
  },
  /** Home nursing — pilot visibility (not on public Clinic catalogue cards). */
  NURSE_LITE: {
    nameEn: "Nurse Lite",
    nameAr: "تمريض لايت",
    sortOrder: 110,
    isPublic: false,
    visibility: "DRAFT",
    highlight: false,
    quoteOnly: false,
    descriptionEn: "Solo nurse marketplace path.",
    descriptionAr: "مسار تمريض فردي للسوق.",
    includedBranches: 1,
  },
  NURSE_PRO: {
    nameEn: "Agency Plus",
    nameAr: "وكالة بلس",
    sortOrder: 120,
    isPublic: false,
    visibility: "PILOT",
    highlight: false,
    quoteOnly: false,
    descriptionEn: "Home nursing agency plus — up to 30 active nurses per month (pilot).",
    descriptionAr: "وكالة تمريض منزلي بلس — حتى ٣٠ ممرضاً نشطاً شهرياً (تجريبي).",
    includedBranches: 1,
  },
  NURSE_AGENCY: {
    nameEn: "Agency",
    nameAr: "وكالة",
    sortOrder: 115,
    isPublic: false,
    visibility: "PILOT",
    highlight: false,
    quoteOnly: false,
    descriptionEn: "Home nursing agency — up to 10 active nurses per month (pilot).",
    descriptionAr: "وكالة تمريض منزلي — حتى ١٠ ممرضين نشطين شهرياً (تجريبي).",
    includedBranches: 1,
  },
};

const ENTITLEMENT_ROWS = planEntitlementRowsForSeed();

/** Upsert plan catalog entitlements from PL-04 matrix (idempotent). */
export async function ensurePlanEntitlements(prisma: PrismaClient): Promise<void> {
  for (const key of Object.values(PlanKey)) {
    const meta = PLAN_META[key];
    const plan = await prisma.plan.upsert({
      where: { key },
      create: {
        key,
        nameEn: meta.nameEn,
        nameAr: meta.nameAr,
        sortOrder: meta.sortOrder,
        isPublic: meta.isPublic,
        visibility: meta.visibility,
        highlight: meta.highlight,
        quoteOnly: meta.quoteOnly,
        descriptionEn: meta.descriptionEn,
        descriptionAr: meta.descriptionAr,
        includedBranches: meta.includedBranches,
      },
      update: {
        nameEn: meta.nameEn,
        nameAr: meta.nameAr,
        sortOrder: meta.sortOrder,
        isPublic: meta.isPublic,
        visibility: meta.visibility,
        highlight: meta.highlight,
        quoteOnly: meta.quoteOnly,
        descriptionEn: meta.descriptionEn,
        descriptionAr: meta.descriptionAr,
        includedBranches: meta.includedBranches,
      },
    });

    for (const ent of ENTITLEMENT_ROWS[key]) {
      await prisma.planEntitlement.upsert({
        where: { planId_key: { planId: plan.id, key: ent.key } },
        create: { planId: plan.id, key: ent.key, valueJson: ent.value as Prisma.InputJsonValue },
        update: { valueJson: ent.value as Prisma.InputJsonValue },
      });
    }
  }
}
