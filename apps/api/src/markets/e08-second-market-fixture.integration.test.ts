/**
 * E08 Localisation (Phase 0 estimate-engine test pass), FIXTURE level: only Egypt exists as a real market pack, so a synthetic second market (code ZQ, SAR,
 * own tax-label config, Arabic and English labels) proves the engine takes country behaviour from the market pack, not from Egypt defaults: invoice currency
 * and tax/licence labels come from ZQ for a ZQ organisation, Egyptian organisations keep Egyptian labels, and an unknown market falls back to neutral labels,
 * never to Egypt's. No real second-country content is claimed.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { UserRole } from "@prisma/client";
import type { JwtUser } from "../auth/jwt-user";
import { resolveMarketTaxLabels } from "../common/market-tax-labels";
import { InvoicesService } from "../invoices/invoices.service";
import { createPrismaClient } from "../prisma/create-prisma-client";
import type { PrismaService } from "../prisma/prisma.service";

const prisma = createPrismaClient();
const invoices = new InvoicesService(prisma as unknown as PrismaService, {} as never);
const stamp = Date.now();
const code = `ZQ${String(stamp).slice(-4)}`;

describe("E08 a second (fixture) market drives currency and labels", () => {
  const tenants: string[] = [];
  let marketId = "";
  const org = async (mId: string, currency: string, tag: string) => {
    const t = (await prisma.tenant.create({ data: { name: `E08 ${tag} ${stamp}`, deploymentCell: "frankfurt", marketId: mId, baseCurrency: currency } })).id; tenants.push(t);
    const clinicId = (await prisma.clinic.create({ data: { tenantId: t, nameEn: `E08 ${tag}`, nameAr: "ف", country: tag === "zq" ? "SA" : "EG", city: "City", addressEn: "S", addressAr: "ش", locationUrl: "https://maps.example/e08", timezone: "Asia/Riyadh", phone: "+966500000000", email: `e08.${tag}.${stamp}@example.com`, licenseNumber: `E08-${tag}-${stamp}`, defaultCurrency: currency } })).id;
    const u = await prisma.user.create({ data: { tenantId: t, email: `e08.${tag}.${stamp}@example.com`, passwordHash: "x", displayName: "admin", role: UserRole.GROUP_ADMIN } });
    const dr = await prisma.user.create({ data: { tenantId: t, email: `e08.${tag}.dr.${stamp}@example.com`, passwordHash: "x", displayName: "dr", role: UserRole.PHYSICIAN } });
    const pt = await prisma.patient.create({ data: { tenantId: t, mrn: `E08-${tag}-${stamp}`, firstNameEn: "L", lastNameEn: "P", gender: "UNKNOWN", phone: "+966500000001" } });
    const enc = await prisma.encounter.create({ data: { tenantId: t, clinicId, patientId: pt.id, clinicianId: dr.id, visitType: "CONSULTATION", status: "DRAFT", visitFeeAmount: 100, visitFeeCurrency: currency } as never });
    return { t, enc: enc.id, admin: { userId: u.id, tenantId: t, email: u.email, role: UserRole.GROUP_ADMIN, additionalRoles: [] } as unknown as JwtUser };
  };
  before(async () => {
    await prisma.$connect();
    marketId = (await prisma.market.create({ data: { code, nameEn: "Fixture market", hostCell: "frankfurt", defaultCurrency: "SAR", defaultLocale: "ar", defaultTimezone: "Asia/Riyadh", weekendDays: [5, 6], enabledLanguages: ["ar", "en"], defaultPhoneRegion: "SA", taxConfig: { invoiceVatPercent: 15, saasVatPercent: 15, defaultVisitFee: 200, trnFormat: "^[0-9]{15}$", trnRequired: false, taxAuthorityNameEn: "Fixture Tax Office", taxAuthorityNameAr: "مكتب الضرائب التجريبي", taxRegistrationLabelEn: "Fixture VAT number", taxRegistrationLabelAr: "الرقم الضريبي التجريبي", licenseLabelEn: "Fixture facility licence", licenseLabelAr: "ترخيص المنشأة التجريبي" } } as never })).id;
  });
  after(async () => { for (const id of tenants) { await prisma.auditLog.deleteMany({ where: { tenantId: id } }).catch(() => undefined); await prisma.tenant.delete({ where: { id } }).catch(() => undefined); } await prisma.market.delete({ where: { id: marketId } }).catch(() => undefined); await prisma.$disconnect(); });

  it("a fixture-market organisation gets the market's currency and both-language labels on its invoice", async () => {
    const o = await org(marketId, "SAR", "zq");
    const inv = await invoices.create(o.t, { encounterId: o.enc, lines: [{ purpose: "Consultation", amountPaid: 100 }] } as never, o.admin);
    assert.equal(inv.currency, "SAR");
    assert.equal((inv as unknown as Record<string, unknown>).clinicTaxRegistrationLabelEn, "Fixture VAT number");
    assert.equal((inv as unknown as Record<string, unknown>).clinicTaxRegistrationLabelAr, "الرقم الضريبي التجريبي");
    assert.equal((inv as unknown as Record<string, unknown>).clinicLicenseLabelEn, "Fixture facility licence");
  });

  it("an Egyptian organisation keeps Egyptian labels and an unknown market falls back to neutral labels, never Egypt's", async () => {
    const eg = await prisma.market.findFirstOrThrow({ where: { code: "EG" } });
    const o = await org(eg.id, "EGP", "eg");
    const inv = await invoices.create(o.t, { encounterId: o.enc, lines: [{ purpose: "Consultation", amountPaid: 100 }] } as never, o.admin);
    assert.equal(inv.currency, "EGP");
    assert.notEqual((inv as unknown as Record<string, unknown>).clinicTaxRegistrationLabelEn, "Fixture VAT number");
    const neutral = resolveMarketTaxLabels(null, "XX");
    assert.ok(!/Egypt|مصر/.test(JSON.stringify(neutral)), "unknown market inherited Egyptian labels");
  });
});
