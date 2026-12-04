# CM07: invoice lifecycle (SHADOW only)

Status: BUILT, FIXTURE_TESTED. HIGH risk: shadow only, no switch-over. Flag `clinic.invoice_lifecycle` is launch-locked OFF.
Nothing is stored and nothing changes how money is taken; `postRevenue` stays the single revenue path.

## Derivation (`apps/api/src/invoices/invoice-lifecycle.ts`)
- **Charged.** For a line with a unit price: quantity × unit price, less the line discount. Prices are VAT-inclusive in this product, so the line tax
  percent only splits the amount for printing and is never added. Otherwise the line's `amountPaid` (today's receipt-style line).
- **Paid.** The allocations of the billing payments linked to the invoice; with none, the sum of the lines' `amountPaid`.
- **Credited.** The credit notes linked to the invoice.
- **Balance** = charged − paid − credited.
- **Status:** `ISSUED`, `PART_PAID`, `PAID`, `OVERPAID` or `CREDITED`. There is no draft: an invoice exists only once it is issued.

## SHADOW parity report
`npm run invoices:shadow -w apps/api -- --month 2026-12` (or `--from`/`--to`, optional `--tenant`, `--json`). It reads one snapshot in a READ ONLY
transaction, so the database refuses any write, and prints counts, amounts and invoice ids only.
- Status distribution and balances per currency.
- **Receipt vs revenue:** a receipt-style invoice must equal the POSTED revenue of its encounter or operation (one invoice each).
- **Payment allocation:** a billing payment must be fully allocated.
- **Cash close:** the period's payments against their allocations.
- **Overpaid** invoices.

Verdict: `PARITY_HOLDS`, `MISMATCHES` or `NO_DATA`. Exit code 0, or 1 for mismatches.

**Found and fixed while building (red then green):** the first rule added the line tax on top. The stored line shape (unit price 450, tax 14%, paid
450) showed prices are VAT-inclusive. With the fix, all 330 December invoices on the dev database read PAID. The remaining dev mismatches are test-fixture
payments created without allocations; every production writer allocates.

## Patient statement (read only, flag ON only)
`GET /invoices/statement?patientId=` lists exactly the invoices today's invoice list shows the viewer (same money visibility rules), with the derived
status, balance and a running balance per currency. No screen yet: per the plan it is shown only after one month-end of shadow parity on the pilot.

## Not built (needs the shadow reading and a founder decision)
- Void through a linked credit note (a write path).
- The stored status column.
- The cashier screens.

## Rollout
1. Deploy (nothing visible).
2. Run the shadow report on the pilot after the next month-end close.
3. When the verdict is `PARITY_HOLDS`, or the mismatches are explained, decide on the stored status column, the screens and the void flow.
