# CM02: one sender (ADR-101), SHADOW parity first

Founder-approved Clinic modification, HIGH risk. **Nothing is switched by this change.**

* `clinic.comms_via_hub` stays launch-locked; per organisation `commsHubMode` stays as it is (SHADOW or unset). The legacy WhatsApp/SMS/email senders keep sending.
* In SHADOW mode every legacy outbound message also gets the hub's dry-run decision stored on the row (`metadata.commsShadow`, existing behaviour).
* New: the parity report per message family, read only:

```
cd apps/api && DATABASE_URL=<db> npm run comms:parity -- [--since <ISO>] [--until <ISO>] [--tenant <id>] [--min-sample 30] [--json]
```

| Family | Hub purposes |
|---|---|
| reminders | APPOINTMENT_REMINDER, RECALL_REMINDER, PAYMENT_REMINDER |
| confirmations | APPOINTMENT_CONFIRMATION, APPOINTMENT_CHANGE, WAITLIST_OFFER |
| otp | ACCOUNT_SECURITY (password reset, security alert); sign-in codes already go through the hub with the legacy fallback and are never dry-run |
| receipts | PRESCRIPTION_UPDATE |
| ownerDigests | STAFF_ALERT, REPORT_DELIVERY |
| other | FAMILY_UPDATE, CONVERSATIONAL_REPLY, REVIEW_INVITATION, MARKETING, SAFETY_ALERT |

Verdict per family: `PARITY_HOLDS` only when every routable message was shadowed, none differed (channel, suppression or a hub refusal) and the sample is at least
`--min-sample`; otherwise `MISMATCHES`, `INCOMPLETE_COVERAGE`, `SAMPLE_TOO_SMALL` or `NO_TRAFFIC`. Mismatches are broken down by kind with up to 10 opaque message ids.
Counts and ids only; no patient, phone or text.

Switch-over (later, per family, founder decision): parity holds over the agreed window, hub provider go-live for the family's channels, then that family to
PRIMARY with the legacy fallback kept for one release.
