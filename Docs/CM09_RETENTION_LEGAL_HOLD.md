# CM09: records retention and legal hold (disposal disabled)

Status: BUILT, FIXTURE_TESTED. Flag `clinic.data_retention_v2` (contracts 1.73.0) is launch-locked OFF. The S19 data-request register
(`clinic.data_requests`, already live) is unchanged.

## What it does (engines dataProtection)
- **Retention per market and record type.** The record types are patients, visits, invoices, documents and appointments.
  - Periods come only from the market pack (`clinicalConfig.retentionRules`), and only when counsel approved them (`approvedBy`).
  - Without an approved period every record is kept (`NO_APPROVED_PERIOD`). Today no market has one.
- **Legal hold always wins.** Holds cover one patient (by MRN), one record type, or the whole organisation, with a reason. Released holds stay as
  history. The organisation's offboarding legal hold (SC-05) counts as an organisation-wide hold.
- **Disposal is permanently disabled.** There is no code path in CM09 that deletes or anonymises a record. The overview shows what the rules would say
  today; "period ended" is reported, never acted on.
- **Erasure plan.** For an ERASURE request in the S19 register, the plan shows what could be erased and what must be kept, and why (hold, period not
  set by counsel, period running). Read only.
- Owner or group admin only, and every hold is audited.

## Where
- API `compliance/retention`: overview, `erasure-plan/:requestId`, `holds`, `holds/:id/release`.
- Web: Records retention (`/quality/retention`) for the owner, only when the flag is ON. e2e asserts the menu entry is absent while OFF.

## Migration
Additive: `20270408120000_cm09_record_legal_hold` adds one table.

## Needs a human
Counsel sets each market's retention periods. Disposal stays off even then, until a separate founder decision.
