import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isErxNoticeKind, noticeI18nKey, noticesForVisit, type ErxNoticeDto } from "./erx-notices";

const n = (o: Partial<ErxNoticeDto>): ErxNoticeDto => ({ id: "n", encounterId: "e1", rxId: "e1", version: 1, kind: "RX_CANCELLED", pharmacyName: null, createdAt: "2026-11-30T10:00:00Z", readAt: null, ...o });
describe("eRx notices (pure)", () => {
  it("keeps only this visit's known kinds, newest first", () => {
    const out = noticesForVisit([n({ id: "a" }), n({ id: "b", createdAt: "2026-11-30T11:00:00Z", kind: "RX_PHARMACY_CHOSEN" }), n({ id: "c", encounterId: "e2" }), n({ id: "d", kind: "FUTURE_KIND" })], "e1");
    assert.deepEqual(out.map((x) => x.id), ["b", "a"]);
    assert.deepEqual(noticesForVisit(undefined, "e1"), []);
  });
  it("kind guard and key", () => { assert.equal(isErxNoticeKind("RX_SUPERSEDED"), true); assert.equal(isErxNoticeKind("x"), false); assert.equal(noticeI18nKey("RX_PHARMACY_CHANGED"), "erx.notice.RX_PHARMACY_CHANGED"); });
});
