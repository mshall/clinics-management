import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Tests only: edit or remove rows guarded by an immutability trigger (LabOrderSnapshot_immutable, RadiologyReferralSnapshot_immutable) inside ONE transaction
 * with `SET LOCAL session_replication_role = replica`, so the trigger is skipped for that transaction alone. Never `ALTER TABLE ... DISABLE TRIGGER`:
 * that switches the guard off for every connection, and test files run in parallel processes (one file's cleanup made another's immutability check fail).
 * Needs a database role allowed to set session_replication_role (the private test databases' postgres role).
 */
export function bypassImmutable<T>(prisma: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
    return fn(tx);
  });
}
