# CM08: licence expiry (warn only)

Status: BUILT, FIXTURE_TESTED. Flag `clinic.credential_expiry_v2` (contracts 1.73.0) is launch-locked OFF. The coordinator's rule: when an existing
flag is already ON for the pilot (`clinic.credential_alerts`), new behaviour gets its own flag.

## What it does (engines credentialExpiry)
- **Daily notices.** In-app staff notices (`StaffInAppNotice`, no outside message) go out when a professional registration (`ProfessionalRegistration.expiresAt`)
  crosses 60, 30 or 7 days before expiry, and when it expires.
  - Recipients: the clinician, the owner(s), group admins, and the clinic admins or branch managers of a branch the clinician works at (from the
    clinician's availability templates). A manager of another branch is not told.
  - Each notice is raised once per registration, expiry date and threshold (`DigestSendLog`), so a renewed licence starts again.
  - Only the register code and expiry date are shown; the registration number is never shown.
- **Before signing.** The sign dialog shows a warning when the signer's licence is expired or expires within 7 days, with the last four digits only.
  Signing is never blocked.
  - Blocking an expired credential is a separate founder decision, needs complete licence data, and is a safety control, never a flag.
- **Unchanged:** the PRVER03 re-verification reminders and expiry, and the S12 manager list.

## Where
- API: `GET /clinicians/me/verification/licence-warnings` (empty while OFF). Daily `LicenceExpiryScheduler`; an organisation is skipped while its flag
  is OFF.
- Web: the warning inside the "Finalize" dialog. Nothing shows while OFF.

## Tests
`apps/api/src/clinician-verification/licence-expiry.integration.test.ts`:
- OFF sends nothing;
- the recipients and the branch rule;
- one notice per threshold (30, then 7, then expired);
- the warning levels;
- nothing is changed.
