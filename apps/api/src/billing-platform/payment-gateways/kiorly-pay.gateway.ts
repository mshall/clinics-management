import { randomUUID } from "node:crypto";
import { signControlPlaneRequest, signWebhook, verifyWebhook } from "@kiorex/contracts";
import { createPayClient, type CreatePaymentIntentRequest, type PayClient, type PaymentIntentView, type RefundView } from "@kiorex/pay-contract/client";
import { isMock } from "../../common/provider-mode";
import type {
  CardSessionResult, ChargeTokenResult, ParsedWebhookEvent, PaymentGateway, PaymentLinkRequest, PaymentLinkResult, RefundRequest, RefundResult, TokenizeResult,
} from "./payment-gateway.interface";

/**
 * Kiorly Pay WS5 (mandate sections 7, 18, 32): the Clinic as a thin client of the WS2 product payment API (`/api/v1/kiorly-pay/v1`) through the
 * `@kiorex/pay-contract` 1.2.0 client SDK. The Clinic holds only its PRODUCT key (signed with signControlPlaneRequest), never a provider credential,
 * never card data, never a clinical value (subject = the invoice id, merchantRef = the organisation).
 *
 * Model C (Kiorly SaaS billing): `context: "SAAS_INVOICE"`, subject SAAS_INVOICE:<KiorlyInvoice.id>. Kept apart from the marketplace (no commission).
 * Confirmation: ONLY the signed product callbacks PaymentIntentStatusChanged / PaymentRefundStatusChanged (verifyWebhook with the callback secret).
 * The generic provider webhook route never accepts this gateway, and a redirect back from checkout never confirms anything.
 * Saved-card charging (renewal auto-charge) is "planned" in the 1.2.0 client: until WS2 serves it, renewals stay on the legacy path.
 *
 * Mode: real when KIORLY_PAY_API_URL and KIORLY_PAY_PRODUCT_SECRET are set and PSP mode is not mock; otherwise an in-process mock product API
 * (no network) so local work and tests run offline. The mock can produce correctly SIGNED callbacks for the dev inbox and tests.
 */
export const KIORLY_PAY_PROVIDER = "kiorly_pay" as const;
const NOT_SERVED = "Saved-card charging through Kiorly Pay is not served yet (pay-contract 1.2.0: planned); renewals use the existing path";

export type KiorlyPayConfig = { mode: "real" | "mock"; baseUrl: string; productKey: string; productSecret: string; callbackSecrets: string[]; webUrl: string; country: string };

export function kiorlyPayConfig(env: NodeJS.ProcessEnv = process.env): KiorlyPayConfig {
  const baseUrl = env.KIORLY_PAY_API_URL?.trim() ?? "";
  const productSecret = env.KIORLY_PAY_PRODUCT_SECRET?.trim() ?? "";
  const real = Boolean(baseUrl && productSecret) && !isMock("psp");
  const callbackSecrets = [env.KIORLY_PAY_CALLBACK_SECRET, env.KIORLY_PAY_CALLBACK_SECRET_PREVIOUS].map((s) => s?.trim()).filter((s): s is string => Boolean(s));
  return {
    mode: real ? "real" : "mock",
    baseUrl,
    productKey: env.KIORLY_PAY_PRODUCT_KEY?.trim() || "kiorly-clinic",
    productSecret,
    // mock mode signs and verifies its own callbacks with a dev secret; real mode never falls back to it
    callbackSecrets: callbackSecrets.length ? callbackSecrets : real ? [] : ["dev-only-kiorly-pay-callback-secret-0000"],
    webUrl: (env.APP_WEB_URL ?? env.WEB_APP_URL ?? "http://localhost:5173").replace(/\/+$/, ""),
    country: env.KIORLY_PAY_COUNTRY?.trim() || "EG",
  };
}

/** Integer minor units from the decimal string the SaaS billing keeps ("150.00" -> 15000), never through floating point. */
export function decimalToMinor(amount: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) throw new Error("Invalid amount");
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
export const minorToDecimal = (minor: number) => (minor / 100).toFixed(2);

/** The subset of the product client the gateway uses (the real SDK client or the offline mock). */
export type KiorlyPayApi = Pick<PayClient, "createIntent" | "getIntent" | "createRefund">;

/** Offline product API for mock mode and tests: same shapes, deterministic, idempotent per key, and able to emit signed product callbacks. */
export class MockKiorlyPayApi implements KiorlyPayApi {
  readonly intents = new Map<string, PaymentIntentView & { orgId: string }>();
  private readonly byKey = new Map<string, string>();
  constructor(private readonly cfg: KiorlyPayConfig) {}
  async createIntent(x: CreatePaymentIntentRequest, c?: { idempotencyKey?: string }): Promise<PaymentIntentView> {
    const key = c?.idempotencyKey ?? randomUUID();
    const prior = this.byKey.get(key);
    if (prior) return this.intents.get(prior)!;
    const id = `pi_mock_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const view = { id, status: "REQUIRES_ACTION" as const, amount: x.amount, refundedMinor: 0, captureMode: x.captureMode ?? "AUTO", subject: x.subject, nextAction: { type: "redirect" as const, url: `${this.cfg.webUrl}/billing?payment=${encodeURIComponent(key)}&kiorlyPay=mock` }, createdAt: new Date().toISOString(), merchantRef: x.merchantRef, orgId: x.merchantRef.orgId };
    this.intents.set(id, view); this.byKey.set(key, id);
    return view;
  }
  async getIntent(id: string, orgId?: string): Promise<PaymentIntentView> {
    const v = this.intents.get(id);
    if (!v || (orgId !== undefined && v.orgId !== orgId)) throw new Error("PAYMENT_INTENT_NOT_FOUND");
    return v;
  }
  async createRefund(intentId: string, x: { orgId: string; amountMinor?: number; reason: string }, c?: { idempotencyKey?: string }): Promise<RefundView> {
    const v = await this.getIntent(intentId, x.orgId);
    return { id: `re_mock_${(c?.idempotencyKey ?? randomUUID()).replace(/[^A-Za-z0-9]/g, "").slice(-20)}`, paymentId: intentId, amountMinor: x.amountMinor ?? v.amount.amountMinor - v.refundedMinor, status: "REQUESTED" as RefundView["status"], currency: v.amount.currency, reason: x.reason };
  }
  /** A SIGNED callback exactly as Kiorly Pay would deliver it (dev inbox "simulate", tests). */
  signedEvent(type: "PaymentIntentStatusChanged" | "PaymentRefundStatusChanged", data: Record<string, unknown>, eventId = `evt_mock_${randomUUID()}`) {
    const body = JSON.stringify({ eventId, type, aggregateType: type === "PaymentIntentStatusChanged" ? "PaymentIntent" : "PaymentRefund", aggregateId: String(data.refundId ?? data.intentId ?? ""), occurredAt: new Date().toISOString(), data });
    const s = signWebhook({ secret: this.cfg.callbackSecrets[0]!, body });
    return { body, headers: { ...s.headers, "X-Kiorly-Event-Id": eventId } as Record<string, string> };
  }
}

export class KiorlyPayGateway implements PaymentGateway {
  readonly key = KIORLY_PAY_PROVIDER;
  readonly cfg: KiorlyPayConfig;
  readonly api: KiorlyPayApi;
  constructor(cfg: KiorlyPayConfig = kiorlyPayConfig(), api?: KiorlyPayApi) {
    this.cfg = cfg;
    this.api = api ?? (cfg.mode === "real"
      ? createPayClient({ baseUrl: cfg.baseUrl, productKey: cfg.productKey, productSecret: cfg.productSecret, signer: (i) => signControlPlaneRequest(i) as { headers: Record<string, string> } })
      : new MockKiorlyPayApi(cfg));
  }

  async createPaymentLink(req: PaymentLinkRequest): Promise<PaymentLinkResult> {
    const intent = await this.api.createIntent({
      merchantRef: { orgId: req.tenantId },
      subject: { type: "SAAS_INVOICE", id: req.invoiceId },
      amount: { amountMinor: decimalToMinor(req.amount), currency: req.currency },
      captureMode: "AUTO",
      context: "SAAS_INVOICE",
      channel: "web",
      country: this.cfg.country,
      returnUrl: `${this.cfg.webUrl}/billing?payment=${encodeURIComponent(req.idempotencyKey)}`,
    }, { idempotencyKey: `clinic.saas.${req.idempotencyKey}`.slice(0, 120) });
    const action = intent.nextAction;
    return { providerRef: intent.id, paymentUrl: action && action.type === "redirect" ? action.url : undefined };
  }

  async createCardSession(): Promise<CardSessionResult> { throw new Error(NOT_SERVED); }
  tokenizeFromWebhook(): TokenizeResult | null { return null; }
  async chargeToken(): Promise<ChargeTokenResult> { throw new Error(NOT_SERVED); }

  /** The generic provider route (`/webhooks/payments/:provider`) never confirms a Kiorly Pay payment: only the signed product callback receiver does. */
  verifyWebhookSignature(): boolean { return false; }

  /** Product callback verification: contract `signWebhook` headers (timestamp + signature), current or previous callback secret. */
  verifyProductCallback(rawBody: string, headers: Record<string, string | undefined>): boolean {
    const h = lowerHeaders(headers); const timestamp = h["x-kiorly-timestamp"]; const signature = h["x-kiorly-signature"];
    return this.cfg.callbackSecrets.some((secret) => verifyWebhook({ secret, body: rawBody, timestamp, signature }).ok);
  }

  /**
   * PaymentIntentStatusChanged / PaymentRefundStatusChanged -> the SaaS billing's neutral event. Only SUCCEEDED confirms a payment; FAILED and CANCELED fail it;
   * UNKNOWN, PROCESSING, AUTHORIZED and the refund states of an intent change nothing here (refunds are settled by their own refund events).
   */
  parseWebhook(payload: unknown): ParsedWebhookEvent {
    const env = (payload ?? {}) as { eventId?: string; type?: string; data?: Record<string, any> };
    const d = env.data ?? {};
    const currency = String(d.currency ?? "EGP");
    const amount = minorToDecimal(Number.isInteger(d.amountMinor) ? d.amountMinor : 0);
    const eventKey = `kp_${String(env.eventId ?? `${d.intentId ?? d.refundId}_${d.sequence ?? d.status}`)}`;
    if (env.type === "PaymentRefundStatusChanged") {
      return { idempotencyKey: eventKey, providerRef: String(d.intentId ?? ""), amount, currency, kind: "refund", status: d.status === "SUCCEEDED" ? "succeeded" : d.status === "FAILED" ? "failed" : "pending" };
    }
    const status = d.status === "SUCCEEDED" ? "succeeded" : d.status === "FAILED" || d.status === "CANCELED" ? "failed" : "pending";
    return { idempotencyKey: eventKey, providerRef: String(d.intentId ?? ""), amount, currency, status, kind: "payment" };
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    if (!req.tenantId) throw new Error("Kiorly Pay refund needs the organisation");
    const r = await this.api.createRefund(req.providerRef, { orgId: req.tenantId, amountMinor: decimalToMinor(req.amount), reason: "Kiorly invoice refund" }, { idempotencyKey: `clinic.refund.${req.idempotencyKey}`.slice(0, 120) });
    return { providerRef: r.id, status: "pending" }; // settled only by the signed PaymentRefundStatusChanged callback
  }
}

/** Header names are case-insensitive (Node lower-cases them; the contract signer writes X-Kiorly-*). */
export function lowerHeaders(headers: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));
}

/** One gateway per process (the registry and the collections service share it; the mock keeps one intent store). */
let shared: KiorlyPayGateway | null = null;
export function kiorlyPayGateway(): KiorlyPayGateway { return (shared ??= new KiorlyPayGateway()); }
/** Tests only. */
export function setKiorlyPayGatewayForTests(g: KiorlyPayGateway | null) { shared = g; }

/**
 * Product callbacks are verified once, by the receiver, then dispatched by the event's subject type. SAAS_INVOICE stays with the SaaS billing;
 * other Clinic subjects (CLINIC_PAY_LINK, model A) register a handler here, so the billing modules do not import each other.
 */
export type KiorlyPayVerifiedEvent = { eventId: string; type: "PaymentIntentStatusChanged" | "PaymentRefundStatusChanged"; data: Record<string, any> };
const subjectHandlers = new Map<string, (e: KiorlyPayVerifiedEvent) => Promise<unknown>>();
export function registerKiorlyPaySubjectHandler(subjectType: string, handler: (e: KiorlyPayVerifiedEvent) => Promise<unknown>) { subjectHandlers.set(subjectType, handler); }
export function kiorlyPaySubjectHandler(subjectType: string | undefined) { return subjectType ? subjectHandlers.get(subjectType) : undefined; }
