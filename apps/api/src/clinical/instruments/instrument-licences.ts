import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { JwtUser } from "../../auth/jwt-user";
import { isPlatformSuperAdmin } from "../../common/platform-super-admin";
import type { PrismaService } from "../../prisma/prisma.service";
import { instrumentByCode, type Instrument } from "./instruments";

/** Codes of instruments whose licence clearance a platform operator recorded (human gate, ClinicalInstrumentLicence). */
export async function clearedInstrumentCodes(prisma: PrismaService): Promise<Set<string>> {
  const rows = await prisma.clinicalInstrumentLicence.findMany({ select: { instrument: true } });
  return new Set(rows.map((r) => r.instrument));
}

export class InstrumentNotLicensedError extends ForbiddenException {
  constructor(inst: Instrument) {
    super({ code: "INSTRUMENT_LICENCE_PENDING", message: `${inst.name.en} needs a recorded licence clearance before use (${inst.licenceNote})`, instrument: inst.code, needsHuman: true });
  }
}

/**
 * Records a licence clearance (platform super admin only, with an evidence reference). This is the human gate: the code path exists so the evidence can be
 * entered in the super admin; no code, seed or test fixture of the product writes it for a real environment.
 */
export async function recordInstrumentLicence(prisma: PrismaService, user: JwtUser, code: string, b: { evidenceRef: string; note?: string }) {
  if (!isPlatformSuperAdmin(user)) throw new ForbiddenException({ code: "PLATFORM_SUPER_ADMIN_REQUIRED", message: "Only a platform super admin records licence evidence" });
  const inst = instrumentByCode(code);
  if (!inst) throw new NotFoundException("Unknown instrument");
  if (inst.licence === "PUBLIC") throw new BadRequestException("This instrument is public and needs no clearance");
  const evidenceRef = (b.evidenceRef ?? "").trim();
  if (evidenceRef.length < 5) throw new BadRequestException("evidenceRef (licence document or agreement reference) is required");
  return prisma.clinicalInstrumentLicence.upsert({
    where: { instrument: inst.code },
    create: { instrument: inst.code, clearedById: user.userId, evidenceRef: evidenceRef.slice(0, 300), note: b.note?.slice(0, 500) ?? null },
    update: { clearedById: user.userId, clearedAt: new Date(), evidenceRef: evidenceRef.slice(0, 300), note: b.note?.slice(0, 500) ?? null },
  });
}
