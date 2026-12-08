import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  claimExportChecklist,
  exportClaimBatchCsv,
  parseRemittanceCsv,
  previewRemittanceCsv,
} from "./claims-file-exchange";

describe("claims file exchange (semi-automated)", () => {
  it("exports CSV with formula guard and checklist", () => {
    const lines = [
      {
        batchId: "b1",
        batchExternalRef: "B-1",
        lineId: "l1",
        externalRef: "INV-1",
        patientRef: "pt_opaque",
        serviceDate: "2026-12-01",
        code: "=CMD",
        amountClaimed: 150.5,
        currency: "EGP",
        status: "SUBMITTED",
        payerCompanyId: "py1",
      },
    ];
    const csv = exportClaimBatchCsv(lines);
    assert.ok(csv.includes("batchId,batchExternalRef"));
    assert.ok(csv.includes("'=CMD") || csv.includes("\"'=CMD\""));
    assert.equal(claimExportChecklist(lines).ok, true);
    assert.equal(claimExportChecklist([]).ok, false);
  });

  it("parses remittance CSV and dry-runs matches without applying", () => {
    const csv = "externalRef,amount\nINV-1,100\nUNKNOWN,50\n";
    const parsed = parseRemittanceCsv(csv);
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.problems.length, 0);
    const preview = previewRemittanceCsv(csv, [
      { id: "cl1", externalRef: "INV-1", amountClaimed: 100, status: "SUBMITTED" },
    ]);
    assert.equal(preview.dryRun, true);
    assert.equal(preview.matchSummary.matched, 1);
    assert.equal(preview.matchSummary.unmatched, 1);
    assert.equal(preview.canApply, true);
  });

  it("refuses apply when parse problems exist", () => {
    const preview = previewRemittanceCsv("nope\n", []);
    assert.equal(preview.canApply, false);
    assert.ok(preview.parseProblems.length >= 1);
  });
});
