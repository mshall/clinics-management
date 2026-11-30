# Patient identity, Clinic stream (30 Nov 2026)

First consumer of `@kiorex/patient-identity` 0.1.0 (vendored at `vendor/kiorex-patient-identity-0.1.0.tgz`, same way as `@kiorex/erx-core`). Plan of record: `kiorex-v2/_docs/identity/PATIENT_IDENTITY_GAP_ASSESSMENT.md`. Branch `feat/patient-identity` (not merged, not deployed). Everything here is a **hint for a human**: nothing merges patients automatically, nothing is government verified.

## What was built

1. **Safety fix, Kiorex booking intake** (`marketplace/marketplace-patient-intake.service.ts`). A phone is not an identity.
   - Same national id: reuse the chart unless the engine reports a conflict (sex or name clearly differ): `409 PATIENT_IDENTITY_CONFLICT`.
   - Phone only: reuse a chart on that phone ONLY when the given AND family name agree (Arabic normalisation, transliteration keys, cross-script skeleton only when no same-script pair exists) and the sexes do not conflict; a different national id on a name-agreeing chart is a different person. Otherwise a NEW patient is created on the shared phone and recorded for duplicate review (audit action `PATIENT_DUPLICATE_REVIEW_FLAGGED`, reason `KIOREX_INTAKE_SHARED_PHONE`, ids only). Mother then child on one phone = two patients; the same person re-booking = one; twins = two.
   - The whole resolution runs in one transaction under the same advisory lock as patient registration.
   - `marketplace/kiorex-import.service.ts` had the same phone + first name reuse: now the same rule (a row with no family name only matches a chart without one).
   - `patients/provisional-patient.service.ts` and `patients.service.ts` (create and phone change) keep `PHONE_IN_USE`, but staff may pass `sharedPhoneConfirmed: true` for a DIFFERENT person on a household phone. Refused when any chart on that phone has the same name (same person). Recorded as `STAFF_SHARED_PHONE_CONFIRMED`.
2. **National ID guard** (`patient-identity/national-id.guard.ts`, used by `PatientsService.create/update`). Tenant market EG only. Invalid format `400 NATIONAL_ID_INVALID`; birth date or sex differing from the number `400 NATIONAL_ID_DOB_MISMATCH` / `NATIONAL_ID_SEX_MISMATCH` unless `identityMismatchAcknowledged: true`. The decoded birth date is returned as `nationalIdDecoded` in the create/update response for the UI to OFFER and is never written. Update only checks a CHANGED number. No existing seed or test used an impossible id through this path (they write through Prisma).
3. **Match, completeness, drafts** (`patient-identity/`)
4. **QR / link self-registration** with a reception inbox.
5. **Web**: register wizard panel and helpers, registration requests inbox, branch links panel with QR, public page.

## Endpoints (all under `/api/v1`)

| Method and path | Flag | Notes |
|---|---|---|
| `POST /patients/identity/match` | `patients.identity_match` | Candidates by indexed, tenant and branch scoped, bounded queries (nationalId in, mrn equality, phone variants equality plus tail match, first-name prefix), ranked with the engine. Top 5: outcome, score, reason attributes and results (never values), masked national id and phone, MRN, name, birth year. 60 per minute per user. Audited without the values (`PATIENT_IDENTITY_SEARCH`). `VERIFIED_EXISTING` only through an agreeing national id. |
| `GET /patients/:id/completeness?workflow=` | none | Engine `assessCompleteness` with the default clinic policy (`standard`, `emergency`, `walk_in_quick`). |
| `POST /patients/onboarding/draft/voice-text` | `patients.voice_draft` | `{transcript (4000 max), locale?}` to a draft plus a match run. Source `VOICE_TRANSCRIPT_UNCONFIRMED`. |
| `POST /patients/onboarding/draft/id-ocr` | `patients.id_ocr_draft` | `{lines (60 max), side}`. Source `OCR_UNCONFIRMED`. Nothing stored. |
| `POST /patients/onboarding/draft/insurance-ocr` | `patients.id_ocr_draft` | Source `SCANNED_NOT_VERIFIED`, `eligibilityChecked: false`. |
| `POST /registration/links`, `GET /registration/links`, `GET /registration/links/:id`, `POST /registration/links/:id/revoke` | `patients.self_registration` on create and show | BRANCH_PERMANENT (no expiry) or SESSION (default 900 s, max 3600 s, single use). `show` re-signs a live link so the QR can be shown again; the token is never stored. |
| `GET /registration/submissions`, `POST /registration/submissions/:id/match`, `/accept`, `/reject` | flag on match and accept | `accept` mode `create` (normal create path with all its checks) or `link` (existing patient staff picked; nothing on it changes). Reject and accept delete the stored form. Pending requests expire after `PATIENT_REG_SUBMISSION_TTL_DAYS` (default 7) and lose their data. |
| `GET /public/registration/:token`, `POST /public/registration/:token` | `patients.self_registration` | No auth. Every bad token (unknown, tampered, expired, revoked, replayed, wrong key) is the same `404 REGISTRATION_LINK_UNAVAILABLE`. Submit never reads patients, so the answer is identical for a known and a new person; idempotent on `idempotencyKey` (namespaced per link); 12 per minute per IP and 20 per token; whitelisted fields only; consent required. |

Staff routes need the roles that may register patients (`PATIENT_MUTATE_ROLES` and the patients tab grants); match and completeness need any tenant staff and use the patients list branch scope.

The draft endpoints, the match search and `registration/submissions/*` are skipped by the generic audit interceptor (their bodies hold search values and form data); each handler records field names and counts only.

## Feature flags (ADR-023: ship ON, OFF answers `403 FEATURE_DISABLED`)

`patients.identity_match`, `patients.self_registration`, `patients.voice_draft`, `patients.id_ocr_draft` (class Module, scopes global/market/org). OFF gates only NEW actions: for self-registration, listing links, revoking and rejecting always work. Ordinary manual registration, search and the phone checks never depend on them. The four keys are in `PENDING_CONTRACT_FLAG_KEYS` until `kiorex-contracts` adds them (NH-PID-3).

## Environment variables

| Variable | Meaning |
|---|---|
| `PATIENT_REG_LINK_KEYS` | JSON array `[{"kid":"k2","secret":"..."},{"kid":"k1","secret":"..."}]`; first signs, all verify; secrets at least 16 bytes. Dev default only when `NODE_ENV` is not `production`. Production without it (or with an unusable one) does NOT stop the API from starting (phase 1B): it logs one warning without values and the registration-link actions answer `503 REGISTRATION_KEYS_NOT_CONFIGURED`. |
| `PATIENT_REG_LINK_REVOKED_KIDS` | Optional comma list of key ids that no longer verify or sign. |
| `PATIENT_REG_SUBMISSION_TTL_DAYS` | Retention of pending requests (1 to 90, default 7). |
| `PATIENT_DOC_TEXT_MODE` | `mock` (default) or `real` (not wired: 501). |
| `APP_WEB_URL` | Existing; the public link is `<APP_WEB_URL>/register/<token>`. |

## Database

Migration `20270314090000_patient_identity_registration` (additive): enums `RegistrationLinkKind`, `RegistrationSubmissionStatus`; tables `RegistrationLink`, `RegistrationSubmission`; indexes `Patient(tenantId, firstNameEn)` and `Patient(tenantId, firstNameAr)`. No existing column is altered or dropped.

## Events

The Clinic outbox carries only types that exist in `kiorex-contracts`; `PatientRegistration*` and `PatientIdentity*` do not. The events (`PatientRegistrationStarted`, `...Completed`, `...Failed`, `PatientIdentityCreated`) are built with the package builders, checked with `assertNoPii`, and stored in the audit trail (`PATIENT_IDENTITY_EVENT`, `metadata.event`) so they can be forwarded once contracts add them.

## Limitations (read before relying on this)

- Format validation only: no government check, the 14th digit of a National ID is not verified. Matcher thresholds are uncalibrated.
- Clinic patients have no passport column: `passportNo` is accepted and reported in `ignoredFields`.
- Phone tail retrieval (`endsWith`) is not index backed (bounded by tenant and `take 50`); the name prefix search is case sensitive with common casings tried.
- Branch scoped staff only match charts in their scope, like the patients list; a duplicate in another branch is not visible to them.
- Two different people with the same given and family name on one phone cannot be told apart without more data (a junior with his father): treated as the same person. Different spellings of one person across scripts can create a duplicate that staff merge later.
- "Same person" on a shared phone with the staff override checks all charts on that phone; the plain PHONE_IN_USE check still reports only the first.
- Real OCR and speech are not wired (`DocumentTextProvider` is mock; PG-14, PG-15). Pasted text is treated as unverified (confidence 0.65), so every extracted field is highlighted for review.
- Registration link delivery by WhatsApp, SMS or email: see `PATIENT_IDENTITY_CLINIC_PHASE1B.md` (mock adapters). Reception is not push notified: the patients page shows the pending count.
- Pending request expiry runs when the inbox is listed, not on a scheduler.
- Consent wording on the public page is a placeholder (NH-PID-1).
- Not covered by Playwright specs yet.
