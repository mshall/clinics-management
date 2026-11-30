# Electronic laboratory orders in Kiorly Clinic (L-P1-1, 30 Nov 2026)

Backlog: `_docs/lab/LAB_BACKLOG.md` L-P1-1; gap rows L-03..L-05, L-25..L-30. Contracts 1.17.0 (vendored: `vendor/kiorex-contracts-1.17.0.tgz`; schemas and examples in `apps/api/openapi/events/`). Pattern: the eRx P0 snapshot (`Docs/ERX_P0_CLINIC.md`). Nothing deployed.

## Order lifecycle
`POST /clinical/lab-orders` creates a DRAFT (tests from the catalogue, free text allowed and flagged `unmapped`). `POST /:id/issue` runs, in this order: prescriber gate (403 `PRACTITIONER_NOT_VERIFIED`), restricted-test policy (422 `LAB_TEST_RESTRICTED`), LAB_RESULTS consent (409 `LAB_ORDER_NO_CONSENT`), duplicate check (409 `LAB_ORDER_DUPLICATE` unless `acknowledgeDuplicates`). Then, in one row-locked transaction: immutable `LabOrderSnapshot` v1 (canonical JSON, SHA-256, `issuedAt`, `validUntil`, prescriber identity and licence, priority, collection type, clinical info, preferred lab, `trustLevel PLATFORM_ATTESTED`), a verification token (hash only), order state, `LabOrderIssued` on the outbox and an audit row. Issuing twice returns the same version and writes nothing.
- Amend `POST /:id/amend`: version N+1 linked to N, N `SUPERSEDED`, its token revoked, `LabOrderSuperseded` + `LabOrderIssued` (`labOrderId = <id>:vN`). Needs the ordering doctor or a supervisor, and a verified amender. Refused once results exist.
- Cancel `POST /:id/cancel {reasonCode, reason}`: snapshot `CANCELLED`, token revoked, `LabOrderCancelled`. Idempotent. Refused once results exist.
- Repeat `POST /:id/repeat`: a new DRAFT with the same tests, which must pass every check again.
- Public check `GET /public/lab-orders/verify/:token` (no auth, shared Rx throttle, uniform 404): `VALID | EXPIRED | CANCELLED | SUPERSEDED`, clinic, doctor, test names. A tampered snapshot is never shown as valid. Web page `/lab-order/:token`.

## Settings and defaults (all fail-safe, engineering placeholders)
| Setting | Default | Where |
|---|---|---|
| `lab_orders.require_verified_prescriber` | **ENFORCE** for every organisation | `Tenant.labOrderRequireVerifiedPrescriber` (OFF/WARN/ENFORCE; no UI yet, platform change) |
| Validity | 30 days; STAT 2, URGENT 7; market `clinicalConfig.labOrderValidityDays` 1..365 | `lab-order-snapshot.ts` |
| Restricted / controlled tests | BLOCK HIV, drugs of abuse / drug screen / toxicology screen, paternity, "DNA test", genetic, karyotype | `LabTestPolicy` platform rows; an organisation ALLOW row authorises (no UI yet) |
| Trust level | `PLATFORM_ATTESTED`, never a legal signature (D-L04) | snapshot |

## Catalogue and mapping
`GET /clinical/lab-orders/catalogue?q=` searches `ServiceCatalogItem` (mapped first). `PUT /catalogue/:id/mapping {loincNum, labTestCode, specimenType, fasting, source}` stores `LabTestMapping` (provenance MANUAL, audited, LOINC format checked). No LOINC dataset is bundled (licence NH-LB item); the organisation enters codes under its own licence.

## Doctor flows
- Lab choice: `GET /eligible-labs` (verified-by-Kiorex active labs fed by `POST /marketplace/v1/lab-order-documents/directory`); empty or unset = left to the patient. An ineligible lab is refused.
- Inbound lab events `POST /marketplace/v1/lab-order-documents/events` (signed marketplace client, idempotent per event): `LabOrderStatusChanged` (learns the lab's order id from `sourceRef`; one lab id can never link two orders; status never moves back), `LabResultReleased` (report link, order RESULTS_READY, doctor notified), `LabStructuredResultsShared` (values with original unit, interval, method; stored only while the patient's LAB_RESULTS consent is active, else audited and dropped), `LabCriticalEscalated` (ids and level only), `LabReportRevoked` (import marked `WITHDRAWN`, values kept but withdrawn, order leaves RESULTS_READY when no active report remains, doctor notified, audited).
- Trend `GET /patients/:id/trend?analyteKey=`: same analyte, same normalised unit, same method share a series; others are separate series with a notice; withdrawn values and superseded report versions are excluded; no conversion.
- Critical: `GET /critical`, `POST /critical/:id/acknowledge` (first acknowledgement wins, audited). Recorded locally; no contract event carries it back to the lab yet.
- Follow-up: the doctor books through the normal appointment API, then `POST /results/:importId/follow-up {appointmentId}` links it (same patient only).

## Web (EN/AR, RTL, light/dark, existing design system)
Composer in the encounter orders panel (flag `clinic.lab_order_handoff`), `/lab-orders` (list, Critical tab), `/lab-orders/:id` (versions with digest and integrity, lab progress, results, withdrawal notice, trend, amend/cancel/repeat/follow-up), public `/lab-order/:token`, sidebar link. Strings in `features/lab-orders/lab-orders-strings.ts` (key parity test).

## Staff app
`kiorly/app/(tabs)/(more)/clinic/patient/[id].tsx` only reads the three latest `/clinical/orders`; there is no Clinic orders screen to extend. Pending (not built).

## Tests executed (30 Nov 2026, synthetic data, own DB `kiorly_lab_orders_test` on :5433)
See `_docs/lab/LAB_CONTINUATION.md` "Clinic stream" for counts. Files: `lab-orders.node.test.ts`, `lab-contract-1170.node.test.ts`, `lab-orders.integration.test.ts`, `apps/web/e2e/lab-orders-doctor.spec.ts`, `lab-orders-strings.node.test.ts`. Private stack: `E2E_DB=kiorly_e2e_lab E2E_API_PORT=3051 E2E_WEB_PORT=5251 E2E_NURSE_PORT=5295 E2E_FLAGS_PORT=4151 bash scripts/e2e-private-stack.sh`, then `LAB_E2E_API_ORIGIN=http://localhost:3051 PLAYWRIGHT_NO_SERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:5251 npx playwright test --project=chromium lab-orders-doctor` (DATABASE_URL on the same DB).

## Not done
Lab-side intake verification and the external-doctor intake API (Lab / Kiorex streams); telemedicine orders (L-04); patient upload of external orders (L-30); UI for the gate, policy and mapping admin; a web page to edit tenant restricted-test ALLOW rows; LOINC licence; the staff app screen; cryptographic or legal signature; reflex testing; PDF print of the order.
