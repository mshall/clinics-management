# WS5: Kiorly Clinic onto the Kiorly Pay gateway (migration plan)

Status: BUILT and FIXTURE_TESTED (offline mock product API, real Postgres). NOT DEPLOYED with the flag on. No real Kiorly Pay endpoint, product secret or callback secret exists yet (UNVERIFIED against the live WS2 service).

Source: Kiorly Pay mandate sections 7, 18, 21, 32 and 41; `@kiorex/pay-contract` 1.2.0 (client SDK), product callbacks from platform commit 89dac412.

## 1. What changed

| Area | Before | After (flag `clinic.kiorly_pay_gateway` ON for the organisation) | Flag OFF (default) |
|---|---|---|---|
| SaaS model C: Kiorly subscription invoice, hosted checkout (`paymob`, `fawry`) | Clinic called Paymob / Fawry itself | `KiorlyPayGateway.createPaymentLink` → `createIntent` (subject `SAAS_INVOICE:<invoiceId>`, context `SAAS_INVOICE`, merchantRef `{orgId}`), payment row `provider = kiorly_pay`, `providerRef = intentId` | unchanged |
| SaaS manual transfer (InstaPay, bank) | local review | unchanged (manual) | unchanged |
| SaaS renewal auto-charge (saved card token) | Clinic's own token charge | **unchanged, legacy**: saved methods are PLANNED in pay-contract 1.2.0, not served by WS2 | unchanged |
| SaaS refund | provider refund API | for `kiorly_pay` rows: `createRefund` (pending) settled only by the signed refund callback | unchanged |
| Standalone model A: clinic invoice pay link | bank transfer / IPN match only | the link also gets an intent (subject `CLINIC_PAY_LINK:<linkId>`, context `CLINIC_INVOICE`, merchantRef `{orgId, branchId}`); the public page shows "Pay online" | unchanged |
| Marketplace model B | not touched by WS5 | not touched | not touched |
| Vendor wire code | `common/vendors/paymob.ts`, `fawry.ts` in the Clinic | deleted; `vendor-psp.gateways.ts` uses the single shared copy in `@kiorex/pay-contract/psp-vendors` | same |
| Mock mode | mock PSP | kept: without `KIORLY_PAY_API_URL` + `KIORLY_PAY_PRODUCT_SECRET` (or with PSP mode mock) the gateway uses an offline mock product API that also signs its own callbacks | same |

## 2. Confirmation: signed callbacks only

* One receiver: `POST /api/v1/webhooks/payments/kiorly-pay/events`. Verified with the contract `verifyWebhook` against `KIORLY_PAY_CALLBACK_SECRET` (or `_PREVIOUS` while rotating). Unsigned or altered bodies get 401.
* Only `PaymentIntentStatusChanged` with `SUCCEEDED` records money. `FAILED`/`CANCELED` close a pending SaaS attempt. `UNKNOWN`, `PROCESSING`, `AUTHORIZED` and `REQUIRES_*` change nothing.
* The callback's `merchantRef.orgId` must equal the organisation that owns the payment or link; otherwise it is ignored (`UNKNOWN_INTENT`).
* The generic route `/webhooks/payments/:provider` refuses `kiorly_pay`. A browser redirect back from checkout never confirms anything.
* Dispatch is by `subject.type`: `SAAS_INVOICE` → SaaS billing; `CLINIC_PAY_LINK` → collections.

## 3. Never twice

* Every payment is executed only by the provider written on its own row. A flag flip affects only NEW attempts; an existing Paymob/Fawry payment still completes through its own provider route, and an existing `kiorly_pay` payment still completes through Kiorly Pay after the flag is turned off (the gateway is always registered).
* Intent creation is idempotent per key: `clinic.saas.<paymentKey>`, `clinic.link.<linkId>`, `clinic.refund.<refundKey>`.
* SaaS callbacks: deduplicated by `KiorlyPaymentWebhookEvent (provider, idempotencyKey = kp_<eventId>)`, and a payment already SUCCEEDED is never applied again.
* Pay-link callbacks: the first delivery claims `ClinicPayMatch (tenantId, dedupeKey = KPAY:<intentId>)`. Redeliveries, parallel deliveries and redeliveries under a new event id hit the unique key. Tested with 5 parallel deliveries: one clinic payment.
* An amount or currency mismatch, a missing invoice, or a refused apply sends the claimed item to the finance review queue (`decision = REVIEW`). It is never auto-applied later.
* Fawry legacy events keep their historical idempotency key format, so redelivered old events stay duplicates.

## 4. Historical references kept

* Additive migration only: `ClinicPayLink.kiorlyPayIntentId TEXT NULL UNIQUE` (`20270404090000_ws5_clinic_pay_link_intent`). No column dropped, renamed or rewritten.
* Existing `KiorlyPayment` rows (`provider = paymob|fawry|instapay|bank`, `providerRef`, `idempotencyKey`) and `KiorlyPaymentWebhookEvent` rows stay as they are, and the legacy webhook routes keep working for them.
* `ClinicPayMatch` IPN rows (`IPN:<bankRef>:<type>`) are untouched. Kiorly Pay rows use their own prefix (`KPAY:`) and `source = KIORLY_PAY`.

## 5. Data to the gateway

Amount, currency, organisation id, branch id, subject id (the invoice or link id), country and a return URL. No patient name, no clinical value and no card data. Card entry happens only on the Kiorly Pay hosted checkout. `assertNoPanOrCvvInBody` still guards the SaaS pay endpoint.

## 6. Cutover (per organisation, human-run)

1. WS2 serves the product API in the target environment. Platform registers the `kiorly-clinic` product key and its `productCallbacks` URL (section 2).
2. Set `KIORLY_PAY_API_URL`, `KIORLY_PAY_PRODUCT_KEY`, `KIORLY_PAY_PRODUCT_SECRET`, `KIORLY_PAY_CALLBACK_SECRET` (secret manager) and PSP mode real. NEEDS_HUMAN.
3. Turn `clinic.kiorly_pay_gateway` on for ONE test organisation. Pay a SaaS invoice and a pay link end to end. Check that only the callback confirmed them.
4. Widen per organisation. The flag is launch-locked; follow the flag gate.
5. Remove the legacy Paymob/Fawry SaaS path only after no `paymob`/`fawry` payment has been PENDING for 30 days, and after WS2 serves saved methods (renewals). Not part of this change.

## 7. Rollback

Turn the flag off. New attempts go back to the legacy providers. In-flight `kiorly_pay` payments and links still complete through the signed callback receiver, which does not depend on the flag. No data migration is needed in either direction.

## 8. Open items

* Renewal auto-charge with saved cards stays legacy until WS2 serves `listSavedMethods` / merchant-initiated charges (pay-contract: PLANNED).
* Confirm with pay-core: the merchantRef for model C (today `{orgId: tenantId}`), and that the callback echoes `merchantRef.orgId` and `subject` unchanged.
* Refunds of model A pay links: a SUCCEEDED refund callback lands in the finance review queue (`REFUND_NEEDS_HUMAN`). The Clinic does not start model A refunds through Kiorly Pay yet.
