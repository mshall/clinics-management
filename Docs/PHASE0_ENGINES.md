# Phase 0 engine integration (1 Dec 2026)

Seven launch-critical capability engines were worked in the Clinic. The rule for this change was **additive, tested, default OFF**: no behaviour change for any organisation while the new flags are unset, no change to the live consent, role or ledger code, additive migration only. Nothing was deployed, and none of the engines is "done" in the programme's sense (that needs a kx-test deployment and a signed-in check; see the per-engine "still open").

Plan and scores: `kiorex-v2/_docs/phase0/ENGINE_INTEGRATION_PLAN.md`.

## Flags (all default OFF; the exact value `true` turns one on)

| Env var | Engine | Effect when ON | When OFF |
|---|---|---|---|
| `INBOUND_DLQ_ENABLED` | E46 | Unexpectedly failed inbound lab events are recorded FAILED, then DEAD after 5 attempts, with their envelope; `GET /admin/inbound-events`, `POST /admin/inbound-events/:id/replay` (organisation administrators, audited) | Identical to before; both endpoints answer 404 |
| `AUDIT_INTEGRITY_ENABLED` | E48 | `GET /admin/audit-integrity`, `POST /admin/audit-integrity/verify` (read-only, organisation administrators) | 404. The job script `npm run audit:verify -w api` needs no flag (it only reads) |
| `SLO_STATS_ENABLED` | E50 | Request statistics middleware and a one-minute burn-rate check; `GET /platform/observability/slo` and `/metrics` (platform operators) | No middleware, no timer, 404 |

E03, E31, E19 and E02 add tests only.

## Per engine

| Engine | What exists | Where | Run it |
|---|---|---|---|
| **E03** tenant isolation | Boots the real compiled API on a free port, two demo organisations, calls every documented route (OpenAPI document) as the first organisation's owner: with the other organisation's ids (reads and writes), with its own ids, and anonymously; an integration-client token; checks the other organisation's rows did not change. A positive control proves the detector sees the other organisation's data when that organisation is the caller. | `apps/api/src/e03-tenant-isolation.integration.test.ts` | `node --import tsx --test src/e03-tenant-isolation.integration.test.ts` (needs the demo seed; runs only on a `test_*` database or `CI=true`, because it writes) |
| **E31** ledger invariants | Seven data invariants over the whole database (revenue gross = net + tax, payment = sum of allocations, allocation = revenue row, refunds <= payment, wallet balance = ledger = open lots, doctor statements, commission charges) and six behaviour invariants on a fresh organisation (awkward cents, over-payment, over-refund, idempotent credit replays, reconcile, revenue-share exactness and stability) | `apps/api/src/e31-ledger-invariants.integration.test.ts` | `node --import tsx --test src/e31-ledger-invariants.integration.test.ts` |
| **E46** inbox and dead-letter | `LabInboundEvent` gains `state`, `attempts`, `lastError`, `lastFailedAt`, `envelope`, `replayedAt`, `replayedBy` (additive migration `20270318090000_inbound_event_dead_letter`); capture wired into `LabResultsService.handleInbound`; replay claims the row atomically, runs the normal handler, audits, puts the row back if it fails again | `apps/api/src/clinical/inbound-dead-letter.service.ts`, `inbound-events.controller.ts`, tests `e46-*` | `node --import tsx --test src/clinical/e46-*.test.ts` |
| **E48** audit tamper evidence | Hash chain over `(createdAt, id)` per organisation, day digests, comparison with a baseline stored elsewhere; structural warnings; read-only endpoint and job | `apps/api/src/audit/audit-integrity*.ts`, `scripts/audit-integrity-verify.ts`, tests `e48-*` | `npm run audit:verify -w api -- --out baseline.json` then later `-- --baseline baseline.json` (exit 1 on suspected tampering) |
| **E19** consent parity | The live consent decisions (five record-share scopes including `RADIOLOGY_REFERRALS`, the PRESCRIPTIONS scope that gates the eRx / Rx hand-off, AI / data / marketplace / marketing) replayed through the engine's `ConsentLedger`; four divergences pinned (see below) | `apps/api/src/compliance/e19-consent-parity.integration.test.ts` + vendored contract fixture | `node --import tsx --test src/compliance/e19-consent-parity.integration.test.ts` |
| **E02** authorization parity | 11 role-gated capabilities x 13 roles against the engine's default-deny policy decision; new-role guard; maker-checker on refunds | `apps/api/src/common/e02-authorization-parity.integration.test.ts` + vendored contract fixture | `node --import tsx --test src/common/e02-authorization-parity.integration.test.ts` |
| **E50** observability | Per-route-class availability and latency objectives, multi-window burn-rate alerts from the shared `@kiorex/engines` 0.1.1 package (vendored tarball), Prometheus text | `apps/api/src/observability/slo/` | `node --import tsx --test src/observability/slo/e50-slo.node.test.ts` |

## Findings (what the tests showed)

* **E03:** no cross-tenant leak found in 927 documented operations (about 680 calls with the other organisation's ids, 201 answered 2xx and each of those was triaged by comparing with the other organisation's own view and with a non-existent id: all behave as scoped or empty).
* **E31:** every data invariant holds on the seeded database. **Gap E31-G1:** a `SERVICE` split payment has no idempotency key and no balance to exhaust, so an identical retry posts a second payment (VISIT and OPERATION targets are protected by their balance). Recorded as a `todo` test; fixing it needs an additive request key and is a money-path change, so it was not made.
* **E19 divergences (pinned, not changed):** D1 `hasActiveConsent` ignores the tenant argument (the hand-off token decision `consentTokenFor` does check it); D2 Clinic consents never expire; D3 a re-grant reuses the row (history is only in the audit log); D4 `DATA_PROCESSING` also accepts any legacy `PatientDataProtectionConsent` row. There is no separate "eRx consent": the eRx hand-off requires an active PRESCRIPTIONS grant. This says nothing about the legal validity of eRx, which is not claimed anywhere.
* **E02:** `employee.manage`, `employee.archive`, `invoice.generate` and `operation.admin_edit_completed` look at the primary role only (additional roles are ignored), unlike the engine and the effective-roles gates. The refund approval flow already has the engine's maker-checker rule.
* **E48:** the audit log had no tamper evidence at all (no chain, no sequence, no trigger). The chain here proves nothing unless a baseline of day digests is kept outside the database; without one the report says so (`NO_BASELINE_FINGERPRINT_ONLY`). A write-time chain would be stronger and needs a write-path change.

## Still open (per engine)

* **E03** quotas and offboarding job; kx-test run; marketplace HMAC platform routes are platform-trusted and only covered by the existing `kx*` suites; the OpenAPI document must stay current (the suite sweeps what the document lists, it was regenerated in this change after being found stale).
* **E31** Lab ledger; kx-test run; E31-G1.
* **E46** only the inbound lab flow is wired (it is the Clinic's claim-then-handle dedupe); no replay screen; no background retry (a redelivery of a failed event is still answered as a duplicate, by design, until an administrator replays it); other inbound paths (WhatsApp, payment webhooks) have their own unique-key dedupe and are untouched.
* **E48** scheduled run of the job and a place to keep baselines (founder decision); write-time chain; other products.
* **E19 / E02** the engines are not the decision point (by instruction); adoption for new sharing paths only.
* **E50** alert delivery: transitions are logged as `SloBurn`; routing to Slack / on-call needs an alert-catalogue entry with a runbook. Statistics are per process and cleared on restart; targets are proposals, never validated by load. OpenTelemetry on the real stack is a separate decision.
