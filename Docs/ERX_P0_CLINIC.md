# eRx P0 in Kiorly Clinic: snapshot, revocation, prescriber gate, public verify (29 Nov 2026)

Scope: ERX backlog P0-1, P0-2, and the Clinic side of P0-4, plus the minimal first step of P1-4 (immutable snapshot). Not built here: cryptographic signing (P1-5), shared `ErxDocument` (P1-2), pharmacy-side items (P0-3, P0-5, P0-6), the Kiorex verify route.

## Prescription snapshot (E-02 first step)
- `PrescriptionSnapshot` is written in the same transaction as sign-off (`EncountersService.finalize`) whenever the visit has medications. It stores the canonical JSON (sorted keys, no whitespace) that was hashed and its SHA-256 (`digestSha256`). It is a digest only: there is no signature or key yet, and nothing labels it "verified".
- Versions: amend + re-sign writes version N+1 with `previousSnapshotId`, the previous digest inside the content, and marks N `SUPERSEDED`.
- Immutability: a database trigger rejects any change to `canonicalJson`, `digestSha256`, `version`, `encounterId`, `provenance`, `issuedAt`. Only status and cancel columns move.
- Print, PDF, QR, WhatsApp send, the verify route and the `PrescriptionIssued` hand-off all read the snapshot, never the live visit rows. The PDF footer prints version and the first 12 hex of the digest.
- Legacy: visits signed before this release have no snapshot. The first print/send/verify freezes the visit as `UNSIGNED_LEGACY` (digest of what the visit says now) with `prescriberVerification = LEGACY_NOT_CHECKED`. The public page and PDF say "Unsigned legacy record" and never show a verified label. The migration also revokes tokens whose visit was amended after the token was minted (the old QR used to show the new content).

## Token revocation (E-23, E-33)
`PrescriptionVerificationToken.revokedAt` / `revokeReason` are now written:
- amend: all tokens of the visit, reason `AMENDED` (public status `SUPERSEDED`); snapshot `SUPERSEDED`;
- cancel: `POST /encounters/:id/prescription/cancel {reason}` (scope `rx.prescribe`; the prescribing doctor, signer, or a group supervisor/admin/owner; reason 3 to 500 chars). Snapshot `CANCELLED`, tokens revoked with reason `CANCELLED` (public status `REVOKED`), audit `RX_CANCELLED`. Idempotent. Print/send/hand-off then fail with `RX_CANCELLED`; an amended visit fails with `RX_AMENDED_RESIGN_REQUIRED` until re-signed.
- Not done yet: telling Pharmacy/Kiorex about a cancellation (needs the contract event, P1-3).

## Prescriber gate (E-07): setting `erx.require_verified_prescriber`
`Tenant.erxRequireVerifiedPrescriber` = `OFF | WARN | ENFORCE`.
- Existing organisations (including Dr Ahmed Shall): `OFF` (migration default). Nothing is checked or recorded.
- New organisations (self sign-up, platform "create organization", Kiorex import): `ENFORCE`.
- `WARN`: signing and issuing proceed; audit `ERX_PRESCRIBER_NOT_VERIFIED_WARN` is recorded and the API returns `warnings: [{code: PRACTITIONER_NOT_VERIFIED, reason}]` (finalize, print, send); the web shows a non-blocking warning toast.
- `ENFORCE`: 403 `{errorCode: PRACTITIONER_NOT_VERIFIED, reason}` at sign-off (visit with medications) and at print/send/hand-off (re-checked against the signer).
- Eligible = `ClinicianVerification.status = VERIFIED`, `nextReverifyAt` not passed, `verifiedProfession` equals the current profession. Reasons: `NOT_VERIFIED`, `EXPIRED`, `PROFESSION_MISMATCH`. There is no SUSPENDED state yet (backlog P4-1); deactivating the seat (`billingSeatActive`) already blocks signing.
- Change it per organisation with `PATCH /admin/platform/tenants/:tenantId {erxRequireVerifiedPrescriber}` (platform admins only; audited as `ERX_PRESCRIBER_GATE_CHANGED`). Moving an existing organisation from OFF to WARN to ENFORCE is a deliberate release decision.
- Tests set the mode explicitly on the seeded tenant and restore it.

## Public verify route hardening (E-27, E-71 Clinic side)
- `GET /public/rx/verify/:token` and `/pdf`: guard `RxVerifyRateLimitGuard` (Postgres-backed shared limiter, per-instance fallback): 60 requests/min per IP, 20/min per token, and a miss budget of 15 not-found results per 10 minutes per IP after which the IP gets 429 (enumeration). 429 body `{errorCode: RATE_LIMITED, retryAfterSec}`.
- Uniform not found: unknown, malformed, oversized and (for the PDF) expired or revoked tokens all return 404 `{errorCode: RX_NOT_FOUND, message: "Prescription not found"}`. A valid token reports `VALID | EXPIRED | REVOKED | SUPERSEDED` (the holder of a 192-bit token learns only its state).
- Access log (structured, `rx_verify_access`): route, outcome, 10-hex hash of the token, 10-hex hash of the IP, timestamp. No token, IP, prescription or patient data. `viewCount` / `lastViewedAt` still update on VALID.
- Public output: clinic name, doctor name, patient initials, items, signed date (date only, no time), expiry date, version and short digest, `legacy` flag. No encounter id, MRN, phone, national id, DOB, diagnosis, notes. Headers: `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`.

## Tests
- Unit: `src/clinical/rx-snapshot.node.test.ts`, `cl03-rx-print.node.test.ts`.
- Integration: `src/clinical/erx-p0.integration.test.ts` (gate OFF/WARN/ENFORCE, expiry, snapshot immutability, amend/re-sign versions, live-row drift, cancel, legacy, uniform 404, throttling and log hygiene), `cl03-rx-share.integration.test.ts`.
- E2E: `apps/web/e2e/cl03-rx-verify.spec.ts` (cancel, then the old QR page is invalid).

## Remaining (see ERX_BACKLOG.md)
Cryptographic signature and KMS (P1-5), `ErxDocument`/lifecycle states (P1-1..P1-4), cancel/supersede events to Pharmacy and Kiorex (P1-3), SUSPENDED/REVOKED verification states (P4-1), Kiorex-side verify hardening (P0-4 Kiorex part), a Clinic UI for the gate setting (platform API only for now). Turning the gate on for the live organisation is the lead's decision.
