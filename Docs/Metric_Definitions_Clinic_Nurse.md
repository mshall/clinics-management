# Metric definitions: Clinic and Nurse

What each figure means, where it comes from, and when it is not shown. A figure whose inputs are not recorded is shown as unknown, never as zero.
Covers the command center and the Nurse operations views. The Reports and Dashboard screens are not yet covered here.

Money is in minor units of one currency. Sample patients are excluded from command center facts.

## Command center facts (off by default)

| Figure | Source | Rule | Coverage |
|--------|--------|------|----------|
| Revenue booked | Invoice lines, by invoice issue date | Amount charged plus the discount given, so it is before discount | Complete |
| Discount | Invoice lines | Unit price x quantity x discount percent | Complete |
| Refunds | Completed billing refunds, by creation date | Sum of amounts | Complete |
| Payments collected | Billing payments, by creation date | Sum of totals. Collections recorded only as visit revenue entries are not included | Partial |
| Operating expense | Expenses not rejected, by date incurred | Sum of amounts | Partial |
| Open receivables | Open insurer claim lines | Claimed less paid, as of today only. Not stated for earlier periods. Patient balances are not included | Partial |
| Gross margin | none | Unsupported: direct cost per service is not recorded | Not shown |

Lapsed patients: completed a visit 90 to 180 days ago, none since and nothing booked ahead.

## Nurse operations

| Figure | Rule |
|--------|------|
| Late visit | Planned start more than 15 minutes ago and nobody on the way |
| Unsigned record | Finished visit without a signed visit record |
| Shift conflict | A visit that is not over overlaps a private-duty shift of the same clinician |
| Verification due | Re-verification date within 30 days, or past |
| Visit hours | Arrival to finish |
| Shift hours worked | Check-in to check-out of completed shifts |
| Busiest week | Visit time plus booked shift length in the busiest ISO week of the period |
| Same-nurse continuity | For patients with two or more finished visits, the share made by their most frequent nurse |
| Visit pay, shift pay | Finished visits x pay per visit; completed shift hours x pay per hour. Unknown if a needed rate is missing |
| Visit revenue | Fee plus home surcharge booked on finished visits. Not money collected |
| Visit contribution | Visit revenue less visit pay. Not profit: travel, consumables, overtime premium, overhead and shift revenue are not recorded |

Days are calendar days in the organisation's time zone.
