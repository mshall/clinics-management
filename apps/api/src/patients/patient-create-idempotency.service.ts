import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import type { JwtUser } from "../auth/jwt-user";
import { PrismaService } from "../prisma/prisma.service";

/** A client key is trimmed and bounded; an empty key means "no idempotency". */
export const normalizeIdempotencyKey = (raw?: string | null): string | undefined => {
  const k = raw?.trim().slice(0, 200);
  return k ? k : undefined;
};

/**
 * Idempotent POST /patients (offline drafts replay): the same Idempotency-Key from the same staff member in the same organisation creates ONE patient and returns
 * the same patient again. The key is namespaced per tenant and user (a key can never probe another user's), only its hash and the patient id are stored, never the body.
 */
@Injectable()
export class PatientCreateIdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  private hash(tenantId: string, user: JwtUser, key: string): string {
    return createHash("sha256").update(`${tenantId}|${user.userId}|${key}`).digest("hex");
  }

  async find(tenantId: string, user: JwtUser, key: string): Promise<string | null> {
    const row = await this.prisma.patientCreateIdempotency.findUnique({ where: { tenantId_keyHash: { tenantId, keyHash: this.hash(tenantId, user, key) } }, select: { patientId: true } });
    return row?.patientId ?? null;
  }

  /**
   * `create` runs at most once per key. A parallel duplicate whose create fails (phone already used by the first request's patient) is answered with the first request's patient.
   * `load` returns the patient view by id (the stored one), so a replay answers exactly like the first call.
   */
  async run<T extends { id: string }>(tenantId: string, user: JwtUser, key: string, create: () => Promise<T>, load: (patientId: string) => Promise<T>): Promise<{ patient: T; replayed: boolean }> {
    const prior = await this.find(tenantId, user, key);
    if (prior) return { patient: await load(prior), replayed: true };
    let patient: T;
    try {
      patient = await create();
    } catch (e) {
      // the first of two parallel requests may have just committed: answer with ITS patient instead of an error
      await new Promise((r) => setTimeout(r, 120));
      const raced = await this.find(tenantId, user, key);
      if (raced) return { patient: await load(raced), replayed: true };
      throw e;
    }
    try {
      await this.prisma.patientCreateIdempotency.create({ data: { tenantId, userId: user.userId, keyHash: this.hash(tenantId, user, key), patientId: patient.id } });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
    return { patient, replayed: false };
  }
}
