# CM10: accountant export

Status: BUILT, FIXTURE_TESTED. Flag `clinic.accountant_export` is launch-locked OFF. Under ADR-011 providers file their own taxes: this is a file for
the organisation's accountant, and Kiorly files nothing.

## What it does
- One file per branch and month, CSV or XLSX, with the shared engines ledger columns (`ledgerExport.LEDGER_EXPORT_COLUMNS`, the same as Dental,
  Radiology and Pharmacy):
  - **Invoices:** one row per line at the invoice's VAT snapshot. Prices are VAT-inclusive, so VAT is carved out (CM07 line rule). The item code comes
    from the service catalogue.
  - **Credit notes:** negative, at the linked invoice's rate.
  - **Payments:** receipts outside the VAT scope, one per payment method.
  - **Tax number:** the clinic tax number from the invoice snapshot.
- The customer reference is the MRN snapshot (else the patient id), never a name.
- Totals per currency and VAT category reconcile with the rows. Problems (for example an unknown VAT category) are listed, never treated as zero.
- The XLSX has Ledger, Totals and, when needed, Problems sheets. The CSV has one BOM and spreadsheet-formula neutralising.
- Owner, managers and finance only, with branch scope as today. Read only; one audit row per download.

## Where
- API `GET /reports/accountant-export?clinicId=&month=YYYY-MM&format=csv|xlsx`.
- Web: an "Accountant export" card on Reports, shown only when the flag is ON and to those roles. e2e asserts it is absent while OFF.

## Tests
- `apps/api/src/reports/accountant-export.node.test.ts`: VAT carve-out, negative credits, receipts per method, no names.
- `apps/api/src/reports/accountant-export.integration.test.ts`: flag, roles, scope, CSV and XLSX output, read only.
- The ADR-011 guard (`no-tax-authority.node.test.ts`) stays green.
