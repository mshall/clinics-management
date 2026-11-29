import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VerificationStatus } from "@prisma/client";
import { assessPrescriber } from "./erx-prescriber-gate";
import { buildSnapshotContent, canonicalJson, digestOfContent, sha256Hex, snapshotIntegrityOk } from "./rx-snapshot";
import { toVerificationView, type PrintedRx } from "./rx-print";

describe("ERX P0 rx snapshot (pure)", () => {
  it("canonical JSON sorts keys, drops undefined, is stable", () => {
    assert.equal(canonicalJson({ b: 1, a: [{ d: 1, c: undefined, b: "x" }], z: null }), '{"a":[{"b":"x","d":1}],"b":1,"z":null}');
    assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
  });
  it("digest is SHA-256 of the canonical text and detects tampering", () => {
    const c = buildSnapshotContent(
      { encounterId: "e1", clinicNameEn: "C", clinicNameAr: null, doctorName: "Dr A", patientName: "P Q", issuedAt: new Date("2026-11-29T10:00:00Z"), items: [] },
      1,
      null,
    );
    const { canonical, digest } = digestOfContent(c);
    assert.equal(digest, sha256Hex(canonical));
    assert.ok(snapshotIntegrityOk({ canonicalJson: canonical, digestSha256: digest }));
    assert.ok(!snapshotIntegrityOk({ canonicalJson: canonical.replace("Dr A", "Dr B"), digestSha256: digest }));
  });
  it("public view: date only, initials only, no encounter or patient identifiers", () => {
    const printed: PrintedRx = {
      encounterId: "enc-secret", clinicNameEn: "C", clinicNameAr: null, doctorName: "Dr A", patientName: "Karim Fathy", signedAt: "2026-11-29T10:11:12.000Z",
      items: [], verifyUrl: null, version: 3, digestShort: "abcdef012345", legacy: false,
    };
    const v = toVerificationView(printed, new Date("2026-12-13T10:00:00Z"));
    const json = JSON.stringify(v);
    assert.ok(!json.includes("enc-secret") && !json.includes("Fathy") && !json.includes("10:11"));
    assert.ok(v.status === "VALID" && v.signedAt === "2026-11-29" && v.expiresAt === "2026-12-13" && v.patientInitials === "K. F.");
  });
});

describe("ERX P0 prescriber eligibility (pure)", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  const future = new Date("2027-01-01T00:00:00Z");
  it("only VERIFIED, unexpired, same-profession is eligible", () => {
    assert.equal(assessPrescriber({ status: VerificationStatus.VERIFIED, verifiedProfession: "PHYSICIAN", nextReverifyAt: future }, "PHYSICIAN", now).eligible, true);
    assert.equal(assessPrescriber({ status: VerificationStatus.VERIFIED, verifiedProfession: null, nextReverifyAt: null }, "PHYSICIAN", now).eligible, true);
    const r = (row: Parameters<typeof assessPrescriber>[0], p = "PHYSICIAN") => {
      const x = assessPrescriber(row, p, now);
      return x.eligible ? "OK" : x.reason;
    };
    assert.equal(r(null), "NOT_VERIFIED");
    assert.equal(r({ status: VerificationStatus.UNVERIFIED, verifiedProfession: null, nextReverifyAt: null }), "NOT_VERIFIED");
    assert.equal(r({ status: VerificationStatus.REJECTED, verifiedProfession: null, nextReverifyAt: null }), "NOT_VERIFIED");
    assert.equal(r({ status: VerificationStatus.EXPIRED, verifiedProfession: null, nextReverifyAt: null }), "EXPIRED");
    assert.equal(r({ status: VerificationStatus.VERIFIED, verifiedProfession: null, nextReverifyAt: new Date("2026-11-01") }), "EXPIRED");
    assert.equal(r({ status: VerificationStatus.VERIFIED, verifiedProfession: "DENTIST", nextReverifyAt: future }), "PROFESSION_MISMATCH");
  });
});
