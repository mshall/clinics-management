/**
 * ADR-110 MessagingHub fixture helpers for marketplace invitations.
 *
 * Live WhatsApp/SMS dispatch stays blocked until counsel enablement.
 * Fixture payloads are PHI-free: channel, templateId, locale, jtiHash only —
 * never raw activation tokens or phone numbers.
 */
import { createHash, randomUUID } from "node:crypto";

export type InviteDispatchChannel = "WHATSAPP" | "SMS";

export type InviteDispatchFixture = {
  channel: InviteDispatchChannel;
  templateId: string;
  locale: "ar" | "en";
  /** SHA-256 hex of the invite jti — never the raw jti/token. */
  jtiHash: string;
};

export type BuildInviteDispatchFixtureInput = {
  jti: string;
  channel?: InviteDispatchChannel;
  templateId?: string;
  locale?: "ar" | "en";
  /** Forbidden on purpose — callers must not pass phone/token into the fixture builder. */
  phone?: never;
  activationToken?: never;
  token?: never;
};

const DEFAULT_TEMPLATE_ID = "marketplace_acquisition_invite_v1";

/** PHI-free template payload for fixture / dry-run dispatch evidence. */
export function buildInviteDispatchFixture(input: BuildInviteDispatchFixtureInput): InviteDispatchFixture {
  if (!input.jti || typeof input.jti !== "string") {
    throw Object.assign(new Error("INVITE_MISSING_JTI"), { code: "INVITE_MISSING_JTI" });
  }
  return {
    channel: input.channel ?? "WHATSAPP",
    templateId: input.templateId ?? DEFAULT_TEMPLATE_ID,
    locale: input.locale ?? "ar",
    jtiHash: createHash("sha256").update(input.jti).digest("hex"),
  };
}

/** Hard stop for live MessagingHub sends (same code as staff POST .../send). */
export function assertLiveDispatchDisabled(): never {
  throw Object.assign(new Error("INVITE_SEND_DISABLED"), {
    code: "INVITE_SEND_DISABLED",
    message: "Marketplace invitation live dispatch stays disabled until counsel and ADR-110 enablement gates are recorded",
  });
}

export type FixtureDispatchAuditDeps = {
  auditLog: {
    create: (args: { data: Record<string, unknown> }) => Promise<unknown>;
  };
};

/** Writes marketplace.acquisition.fixture_dispatch audit evidence (no send, no sentAt). */
export async function recordFixtureDispatch(
  prisma: FixtureDispatchAuditDeps,
  input: {
    tenantId: string;
    patientId: string;
    inviteId: string;
    fixture: InviteDispatchFixture;
  },
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      tenantId: input.tenantId,
      action: "marketplace.acquisition.fixture_dispatch",
      resource: "MarketplaceAcquisitionInvite",
      resourceId: input.inviteId,
      patientId: input.patientId,
      metadata: {
        inviteId: input.inviteId,
        channel: input.fixture.channel,
        templateId: input.fixture.templateId,
        locale: input.fixture.locale,
        jtiHash: input.fixture.jtiHash,
        correlationId: randomUUID(),
      },
    },
  });
}
