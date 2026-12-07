/** CM11: a missing link does not change the reminder; the checklist is independent of the desk check-in. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appendCheckinLink, phoneLast4, prearrivalReady, prearrivalSteps } from "./prearrival";

describe("CM11 pre-arrival rules", () => {
  it("does not change a reminder when there is no link", () => {
    const body = "Reminder: appointment on {{time}} at {{clinic}}. Reply CONFIRM or CANCEL.";
    assert.equal(appendCheckinLink(body, null, "Check in before you arrive"), body);
    assert.equal(appendCheckinLink(body, "https://clinic.example/check-in/abc", "Check in before you arrive"), `${body}\nCheck in before you arrive: https://clinic.example/check-in/abc`);
  });

  it("is ready only after details, consent, and any open forms", () => {
    const open = prearrivalSteps({ detailsConfirmedAt: new Date(), consentSignedAt: new Date(), onMyWayAt: null, openFormLinks: 1 });
    assert.equal(open.formsRequired, true);
    assert.equal(open.formsDone, false);
    assert.equal(prearrivalReady(open), false);
    const done = prearrivalSteps({ detailsConfirmedAt: new Date(), consentSignedAt: new Date(), onMyWayAt: new Date(), openFormLinks: 0 });
    assert.equal(done.formsDone, true);
    assert.equal(done.onMyWay, true);
    assert.equal(prearrivalReady(done), true);
    assert.equal(prearrivalReady(prearrivalSteps({ detailsConfirmedAt: null, consentSignedAt: new Date(), onMyWayAt: null, openFormLinks: 0 })), false);
  });

  it("shows only the last four digits of a phone", () => {
    assert.equal(phoneLast4("+20 100 000 1234"), "1234");
    assert.equal(phoneLast4("12"), "");
  });
});
