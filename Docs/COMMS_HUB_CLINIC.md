# Clinic on the Kiorex communication hub (ADR-101, brief B)

Status: BUILT, FIXTURE_TESTED (fake hub over the injected http port). Not deployed, not enabled. `clinic.comms_via_hub` is launch-locked and OFF.

## Switches
- Hub connection (secrets by reference, injected by the deploy): `KIOREX_COMMS_URL`, `KIOREX_COMMS_SECRET`, optional `KIOREX_COMMS_PRODUCT_KEY` (default `kiorly-clinic`), `KIOREX_COMMS_CALLBACK_SECRET`, `KIOREX_COMMS_CALLBACK_SECRET_PREVIOUS` (rotation). Unset = hub path OFF everywhere.
- Flag `clinic.comms_via_hub` (parent `kiorex.comms_ingress`, gate: shadow parity report, hub provider go-live, founder approval).
- Per organisation `Tenant.commsHubMode`: null or `SHADOW` (legacy sends, hub dry run, comparison on `OutboundMessage.metadata.commsShadow`), `PRIMARY` (hub sends, legacy not called).

## What moves
`OutboundMessage` rows (WhatsApp, SMS, e-mail) whose template maps to a hub purpose (`src/comms-hub/comms-hub.mapping.ts`): reminders, confirmations, changes, waitlist, payment reminders, recalls (opt-in), family updates, staff summaries, reports, account security, AI receptionist replies, prescription ready. Template keys come from the contracts 1.33.0 catalogue, one per purpose with no channel suffix (`templateKeyFor("kiorly-clinic", purpose)`, e.g. `clinic.appointment_reminder`). Variables are the catalogue's only (org = public clinic name, clinician, date and time in the clinic timezone, money, count, at), built from the domain, never copied from the legacy row; internal ids go only in `deepLink.ref`. `checkTemplateVariables` runs before enqueue: a row the hub would refuse fails locally (`failureClass TEMPLATE`, the hub's code and paths). Unknown templates and numbers that are not E.164 stay on the legacy sender (never dropped).

## Kept in the Clinic
Consent (E19) and the sample-patient rule run before anything is queued. Safety alerts (home-visit SOS, critical vitals, lab critical values) are not `OutboundMessage` rows and keep their local in-app paths.

## Durable outbox
`CommsOutbox` (mirrors `COMMS_OUTBOX_DDL`), claimed with a lease (`FOR UPDATE SKIP LOCKED`), retried with the same idempotency key (`clinic.om.<outboundId>`) while Kiorex is down; final states update the row and write `COMMS_HUB_FINAL` audit rows (ids and codes only). Retention: an hourly job keeps only `recipient.ref`, `kind` and `subjectRef` and drops `variables` on rows final (SENT, FAILED, EXPIRED) for more than 7 days; a second run changes nothing.

## Callbacks
`POST /api/v1/webhooks/kiorex/communications`: signature (current or previous secret), 5-minute window, 404 when no secret is configured, de-duplicated on event id (`CommsInboundEvent`), tenant-bound. `CommunicationOptOutRecorded` withdraws marketing consent for the channel through the one consent write path (publishes `PatientConsentRevoked`); transactional reminders continue.

## Not done yet (next steps)
- E-mail outbox (password reset and security e-mails, `ACCOUNT_SECURITY`) and staff push (`MobilePushService`) seams.
- Reply forwarding (`/webhooks/kiorex/communications/replies`) and the recipient lookup endpoint: not needed while the Clinic sends contact points inside the signed request and inbound WhatsApp stays on the Clinic webhook.
- Template copy as a hub seed file (`clinic.*`) and usage metering from hub usage in PRIMARY mode.
