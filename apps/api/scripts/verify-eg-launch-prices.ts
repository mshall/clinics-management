import { ensurePlanCatalog } from "../prisma/plan-catalog-seed";
import { createPrismaClient } from "../src/prisma/create-prisma-client";

async function main() {
  const prisma = createPrismaClient();
  await ensurePlanCatalog(prisma);
  const eg = await prisma.market.findFirst({ where: { code: "EG" } });
  if (!eg) {
    console.log("NO EG MARKET");
    await prisma.$disconnect();
    return;
  }
  const plans = await prisma.plan.findMany({
    where: { visibility: { in: ["PUBLIC", "PILOT"] } },
    orderBy: { sortOrder: "asc" },
    include: {
      prices: {
        where: {
          marketId: eg.id,
          OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
          validFrom: { lte: new Date() },
        },
      },
    },
  });
  for (const p of plans) {
    const amounts = p.prices.map((x) => `${x.interval}:${String(x.amount)}`).join(",");
    console.log([p.visibility, p.key, p.nameEn, `h=${p.highlight}`, `q=${p.quoteOnly}`, amounts || "(no price)"].join(" | "));
  }
  console.log("trial.standardDays", (eg.commercialConfig as { trial?: { standardDays?: number } })?.trial?.standardDays);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
