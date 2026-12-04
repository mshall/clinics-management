import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyseClinicDocument } from "./document-intelligence";

describe("analyseClinicDocument (E09 fixture)", () => {
  it("always returns decisionRequired and never ACCEPT for #blur", () => {
    const r = analyseClinicDocument({
      documentRef: "doc_1",
      mimeType: "image/jpeg",
      byteLength: 1200,
      label: "licence#blur",
    });
    assert.equal(r.decisionRequired, true);
    assert.equal(r.advisory, true);
    assert.equal(r.recommendation, "REPLACE");
    assert.equal(r.quality, "BLUR");
  });

  it("ACCEPT still requires a human for a clean fixture licence", () => {
    const r = analyseClinicDocument({
      documentRef: "doc_ok",
      mimeType: "application/pdf",
      byteLength: 50_000,
      label: "ems-licence.pdf",
    });
    assert.equal(r.decisionRequired, true);
    assert.ok(r.recommendation === "ACCEPT" || r.recommendation === "REVIEW");
  });
});
