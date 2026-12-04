# CM06: insurance v2 (plans, estimate by plan, coverage at check-in, denial queue)

Status: BUILT, FIXTURE_TESTED. Flag `clinic.insurance_v2` is launch-locked OFF. Payers stay MANUAL or MOCK; REAL is refused and MOCK is refused in
production.

The existing payer register (`clinic.payers_tpa`: payers, contracted prices, claim batches, claim lines, remittances) and the S06 rows
(`clinic.insurance_claims`: eligibility, pre-authorisation with lines and the engine's states, estimate, denial report) are unchanged.

## What it adds (engines insurance core)
- **Plan registry.** Each payer has plans: code, name, coverage, copay, annual limit, services needing pre-authorisation, and excluded services.
  A payer without plans gets a "Default plan" (100%) the first time the registry is opened with the flag ON, so pilot data is not touched while OFF.
  Only managers and finance change plans.
- **Plan prices.** A plan-specific price wins over the payer-wide contracted price (engines `PayerRegistry.contractedPrice`).
- **Estimate by plan** (read only). The payer's share is capped by:
  - the plan's coverage;
  - the contract's patient copay percent, when the price is the payer-wide one;
  - the latest usable eligibility answer.
  The copay is the answer's, else the plan's. An excluded service is paid by the patient. The estimate says when pre-authorisation is needed. Without a
  usable answer the patient pays everything, as in S06.
  The annual limit is enforced: the payer share is capped at the plan's yearly benefit less what this payer already approved for the patient in
  that calendar year (accepted or paid claim lines). The estimate shows the limit, the amount used and what remains.
- **Coverage at booking and check-in.**
  - Shows the patient's primary card (CM04) and the latest answer, with these states: no insurance, card not valid, needs check, eligible, partly
    covered, not eligible.
  - The front desk records the payer's answer (MANUAL) on the check-in panel.
  - MOCK uses the card's plan.
- **Denial work queue** over the existing rejected claim lines.
  - Each denial gets a coded reason (10 codes, EN and AR), a follow-up status (open, in progress, appealed, written off, closed), an assignee and a note.
  - Resubmitted lines show as resubmitted.
  - Open denials are aged in 0–30, 31–60, 61–90 and over-90 day buckets.
  - Closing or writing off needs a code.
  - The claim line itself is never changed.

## Where
- API `clinic/insurance-v2/*`: `plans`, `payers/:id/plans`, `plans/:id`, `plans/:id/prices`, `estimate`, `patients/:id/coverage`,
  `patients/:id/coverage/check`, `denials`, `denials/:claimLineId`.
- Web: "Insurance plans and denials" (managers and finance), and a coverage badge on the quick check-in panel. Both are shown only when the flag is ON;
  e2e asserts the menu entry is absent while OFF.

## Migration
Additive: `20270408110000_cm06_insurance_v2` adds three tables (`PayerPlan`, `PayerPlanServicePrice`, `ClaimDenialWork`). No backfill.

## Tests
`apps/api/src/nurse/wc-insurance-v2.integration.test.ts` and `insurance-denial-codes.node.test.ts`. The S06 tests are unchanged and green.
